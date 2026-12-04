import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPack, type Row } from './packLoader';
import { upsertRecord } from '../db/upsert';
import { matchingOrganizations } from '../db/identities';
import { recomputeAssessments } from '../shared/scoring';

const names=['profile.json','capabilities.json','offerings.json','local_orgs.json','operator_thesis.md'] as const;
type Baseline = { version:2; hashes:Record<string,string|null>; snapshots:Record<string,unknown> };
function readSnapshots(dir:string):Record<string,unknown> {
  return Object.fromEntries(names.map(name=>{const file=join(dir,'pack',name); if(!existsSync(file)) return [name,null]; const content=readFileSync(file,'utf8'); return [name,name.endsWith('.json') ? JSON.parse(content) : content];}));
}
function hashes(dir:string):Record<string,string|null> {
  return Object.fromEntries(names.map(name=>{const file=join(dir,'pack',name);return [name,existsSync(file)?createHash('sha256').update(readFileSync(file)).digest('hex'):null];}));
}
export function recordPackBaseline(dir:string):void {
  const baseline:Baseline={version:2,hashes:hashes(dir),snapshots:readSnapshots(dir)};
  writeFileSync(join(dir,'runs','pack-baseline.json'),JSON.stringify(baseline));
}
function valuesEqual(old:unknown, value:unknown):boolean {
  if(typeof value==='boolean') return Number(old)===Number(value);
  if(value!==null && typeof value==='object') {try { return JSON.stringify(typeof old==='string'?JSON.parse(old):old)===JSON.stringify(value); } catch {return false;} }
  return old===value;
}
const sameName=(a:unknown,b:unknown)=>typeof a==='string' && typeof b==='string' && a.trim().toLowerCase()===b.trim().toLowerCase();
function dbField(row:Row,key:string):unknown { const column=key in row?key:`${key}_json`; return row[column]; }
function columns(db:Database,table:string):Set<string> {return new Set((db.query(`PRAGMA table_info("${table}")`).all() as {name:string}[]).map(x=>x.name));}
function changes(db:Database,table:string,old:Row|null,incoming:Row,base:Row|null,authoritative:boolean):Row {
  const result:Row={}; const allowed=columns(db,table);
  for(const [key,value] of Object.entries(incoming)) {
    if(key==='id') continue;
    const column=allowed.has(key)?key:allowed.has(`${key}_json`)?`${key}_json`:null;
    if(!column) continue;
    // Boolean/mode preferences default cleanly in databases migrated from packs that omit them.
    const defaultPrior =
      table === 'operator_profile' && (key === 'prefer_owner_led_buyers' || key === 'allow_cold_outreach')
        ? false
        : table === 'operator_profile' && key === 'geography_mode'
          ? 'local_tiers'
          : null;
    const prior=base?.[key] ?? defaultPrior;
    if(base && valuesEqual(prior,value)) continue;
    if(old && valuesEqual(dbField(old,key),value)) continue;
    if(old && !authoritative) {
      if(!base || !valuesEqual(dbField(old,key) ?? null,prior)) throw new Error(`Conflicting workspace pack edit: ${table}.${key}`);
    }
    result[key]=value;
  }
  return result;
}
/** Merge externally edited fields against the last exported snapshot, rejecting conflicting writes. */
export function reconcilePack(db:Database,dir:string,options:{authoritative?:boolean}={}):boolean {
  const path=join(dir,'runs','pack-baseline.json'); const current=hashes(dir);
  let raw: unknown=null; try {raw=JSON.parse(readFileSync(path,'utf8'));} catch { /* a cloned workspace has no local baseline */ }
  const baseline=raw && typeof raw==='object' && 'version' in raw && raw.version===2 ? raw as Baseline : null;
  const legacy=raw && typeof raw==='object' && !baseline ? raw as Record<string,string|null> : null;
  const changed=(name:string)=>baseline ? baseline.hashes[name]!==current[name] : legacy ? legacy[name]!==current[name] : true;
  if(!names.some(changed)) return false;
  if(legacy && names.some(changed)) throw new Error('Workspace pack changed without a merge baseline; resolve the pack and database changes before syncing.');
  const pack=loadPack(dir); const authoritative=options.authoritative===true;
  let modified=false;
  const apply=(table:string,id:string,data:Row,base:Row|null)=>{const old=db.query(`SELECT * FROM "${table}" WHERE id=?`).get(id) as Row|null;const patch=changes(db,table,old,data,base,authoritative);if(!old||Object.keys(patch).length){upsertRecord(db,table,{...patch,id},'operator');modified=true;}};
  db.transaction(()=>{
    if(pack.profile && changed('profile.json')) {
      const base=baseline?.snapshots['profile.json'] as Row|null|undefined;
      apply('operator_profile','default',{...pack.profile,is_initialized:1},base ? {...base,is_initialized:1}:null);
    }
    if(pack.profile && changed('operator_thesis.md') && current['operator_thesis.md']!==null) {
      const base=baseline?.snapshots['operator_thesis.md'];
      apply('operator_profile','default',{operator_thesis_md:pack.thesis},baseline?{operator_thesis_md:typeof base==='string'?base:''}:null);
    }
    for(const [file,table,records] of [['capabilities.json','operator_capabilities',pack.capabilities],['offerings.json','commercial_offerings',pack.offerings]] as const) {
      if(!changed(file) || current[file]===null) continue;
      const old=db.query(`SELECT * FROM "${table}" ORDER BY id`).all() as Row[];
      const previous=Array.isArray(baseline?.snapshots[file]) ? baseline!.snapshots[file] as Row[] : [];
      const seen=new Set<string>(); const incomingNames=new Set<string>();
      for(const row of records) {const name=String(row.name).trim().toLowerCase(); if(incomingNames.has(name)) throw new Error(`Duplicate name in ${file}: ${row.name}`);incomingNames.add(name);}
      for(const row of records) {
        const requested=typeof row.id==='string' && row.id ? row.id : null;
        const byId=requested ? old.find(r=>r.id===requested) : undefined;
        const byName=old.filter(r=>sameName(r.name,row.name));
        if(byName.length>1) throw new Error(`Ambiguous name in ${file}: ${row.name}`);
        if(requested && !byId && byName.length) throw new Error(`Conflicting ID in ${file}: ${row.name}`);
        const match=byId ?? (!requested ? byName[0] : undefined);
        const id=String(match?.id ?? requested ?? crypto.randomUUID());
        if(seen.has(id)) throw new Error(`Duplicate ID in ${file}: ${id}`);
        seen.add(id);
        const base=previous.find(r=>typeof r.id==='string' && r.id===id) ?? previous.find(r=>sameName(r.name,match?.name ?? row.name)) ?? null;
        apply(table,id,row,base);
      }
      for(const row of old) if(!seen.has(String(row.id))) {
        const base=previous.find(r=>r.id===row.id) ?? previous.find(r=>sameName(r.name,row.name)) ?? null;
        if(!authoritative && (!base || Object.entries(base).some(([key,value])=>key!=='id' && !valuesEqual(dbField(row,key),value)))) throw new Error(`Conflicting removal in ${file}: ${row.name}`);
        if(table==='commercial_offerings' && db.query('SELECT id FROM opportunities WHERE offering_id=? LIMIT 1').get(String(row.id))) throw new Error(`Cannot remove offering ${row.name}: an opportunity references it`);
        db.query(`DELETE FROM "${table}" WHERE id=?`).run(String(row.id)); modified=true;
      }
    }
    if(changed('local_orgs.json') && current['local_orgs.json']!==null) for(const org of pack.localOrgs) {
      const previous=Array.isArray(baseline?.snapshots['local_orgs.json']) ? baseline!.snapshots['local_orgs.json'] as Row[] : [];
      const sameNameBefore=previous.filter(r=>sameName(r.name,org.name));
      const base=sameNameBefore.length===1 ? sameNameBefore[0]! : null;
      let matches=matchingOrganizations(db,org);
      if(!matches.length && base) matches=matchingOrganizations(db,base);
      if(matches.length>1) throw new Error(`Ambiguous organization: ${org.name}. Specify its city, state, or website in local_orgs.json.`);
      apply('networking_orgs',String(matches[0]?.id ?? crypto.randomUUID()),org,base);
    }
  })();
  if(modified) recomputeAssessments(db);
  return modified;
}
