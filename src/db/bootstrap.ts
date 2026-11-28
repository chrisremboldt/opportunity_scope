import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openDatabase, getOrm } from './client';
import { sql } from 'drizzle-orm';
import { upsertRecord, type Row } from './upsert';
import { resolveWorkspaceDir, ensureWorkspaceDirs } from '../workspace/resolver';
import { loadPack } from '../workspace/packLoader';
import { exportWorkspaceState, hydrateWorkspaceState } from '../workspace/sync';
import { reconcilePack, recordPackBaseline } from '../workspace/packReconcile';
import { repairIdentities } from './repairIdentities';
import { recomputeAssessments } from '../shared/scoring';
const seedId=(kind:string,row:Row)=>createHash('sha256').update(`${kind}:${String(row.slug ?? row.name)}`).digest('hex').slice(0,32);
export function bootstrapWorkspace(path?:string) {
  const workspaceDir=resolveWorkspaceDir(path); ensureWorkspaceDirs(workspaceDir);
  const db=openDatabase(join(workspaceDir,'db','opportunity_scope.sqlite'));
  try {
    const pack=loadPack(workspaceDir);
    const defaultIndustries=JSON.parse(readFileSync(join(import.meta.dir,'../../profiles/default-us-industries.json'),'utf8')) as Row[];
    const seeds=pack.industries ?? defaultIndustries;
    const hasProfile=getOrm(db).get(sql`SELECT id FROM operator_profile WHERE id = ${'default'}`);
    // An existing empty database can result from an interrupted first boot.
    const hydrated=!hasProfile && hydrateWorkspaceState(db,workspaceDir);
    if (!hasProfile && !hydrated) {
      db.transaction(()=>{
        upsertRecord(db,'operator_profile',{id:'default',is_initialized:pack.profile ? 1 : 0,...pack.profile,operator_thesis_md:pack.thesis},'operator');
        for(const row of pack.capabilities) upsertRecord(db,'operator_capabilities',{id:seedId('cap',row),...row},'operator');
        for(const row of pack.offerings) upsertRecord(db,'commercial_offerings',{id:seedId('offering',row),...row},'operator');
        for(const row of seeds) upsertRecord(db,'industries',{id:seedId('industry',row),...row},'public_data');
        for(const row of pack.localOrgs) upsertRecord(db,'networking_orgs',row,'operator');
      })();
    }
    const repaired=repairIdentities(db,seeds);
    const reconciled=(hasProfile || hydrated) && reconcilePack(db,workspaceDir,{authoritative:hydrated});
    const rescored=recomputeAssessments(db);
    const seeded=!hasProfile && !hydrated && pack.profile;
    if (seeded) recordPackBaseline(workspaceDir);
    if (repaired || reconciled || rescored || seeded) exportWorkspaceState(db,workspaceDir);
    else recordPackBaseline(workspaceDir);
    return {db,workspaceDir};
  } catch (error) {
    db.close();
    throw error;
  }
}
