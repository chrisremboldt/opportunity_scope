import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootstrapWorkspace } from '../src/db/bootstrap';
import { createApp } from '../src/server/app';
import { parseOperatorMutation } from '../src/shared/schemas';
import type { IndustryResearch } from '../src/shared/types';

describe('workspace API workflow', () => {
 test('persists a pursuit, private relationship and collected cash; filters events and commits exports', async () => {
  const dir=mkdtempSync(join(tmpdir(),'scope-api-'));
  try {
   Bun.spawnSync(['git','init',dir]); Bun.spawnSync(['git','-C',dir,'config','user.email','test@example.invalid']); Bun.spawnSync(['git','-C',dir,'config','user.name','Test']);
   const {db}=bootstrapWorkspace(dir); const app=createApp(db,dir);
   const post=async(path:string,data:unknown)=>app.request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
   const pursuit=await (await post('/api/pursuits',{name:'Example firm',operator_notes:'Private context'})).json() as {id:string};
   const person=await (await post('/api/people',{full_name:'Example contact',company_id:pursuit.id,is_private_contact:1})).json() as {id:string};
   await post('/api/relationships',{from_person_id:'operator',to_person_id:person.id,path_status:'possible',relationship_strength:'direct_warm'});
   const profile = await app.request('/api/profile', {
     method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ home_time_zone: 'America/Chicago' }),
   });
   expect(profile.status).toBe(200);
   await post('/api/events',{title:'Past',start_at:'2020-01-01T00:00:00.000Z'}); const futureEvent=await (await post('/api/events',{title:'Future',start_at:'2099-01-01T00:00:00.000Z'})).json() as {id:string};
   await post('/api/financial-events',{event_type:'invoice_sent',amount_usd:400}); await post('/api/financial-events',{event_type:'cash_collected',amount_usd:100});
   const overrideRes=await post('/api/assessments/override',{subject_type:'company_handshake',subject_id:pursuit.id,score_0_to_100:88,override_reason:'Warm owner relationship'}); expect(overrideRes.status).toBe(201);
   const debriefRes=await post(`/api/events/${futureEvent.id}/debrief`,{debrief_notes:'Great conversation with owner',people_met:[{full_name:'Met Owner',role_title:'President',company_name:'Debrief Co',confirmed_pain:'Manual dispatch bottleneck'}]}); expect(debriefRes.status).toBe(201);
   const capRes=await post('/api/capabilities',{name:'Custom Integration',category:'engineering',kind:'delivery',proficiency:5}); expect(capRes.status).toBe(201);
   const offRes=await post('/api/offerings',{name:'Diagnostic Sprint',offering_type:'diagnostic_advisory',typical_price_min_usd:5000,typical_price_max_usd:10000}); expect(offRes.status).toBe(201);
   const dossier=await (await app.request(`/api/pursuits/${pursuit.id}/dossier`)).json() as {people:unknown[],company:{score_0_to_100:number,is_manual_override:number}}; expect(dossier.people).toHaveLength(1); expect(dossier.company.score_0_to_100).toBe(88); expect(dossier.company.is_manual_override).toBe(1);
   const network=await (await app.request('/api/events-network')).json() as {events:{title:string}[],relationships:{path_status:string}[]}; expect(network.events).toMatchObject([{title:'Future',local_date:'2098-12-31'}]); expect(network.relationships.some(r=>r.path_status==='possible')).toBe(true);
   const networkWithPast=await (await app.request('/api/events-network?include_past=true')).json() as {events:{title:string}[]}; expect(networkWithPast.events.map(e=>e.title)).toContain('Past');
   const ledger=await (await app.request('/api/ledger')).json() as {cash_collected:number}; expect(ledger.cash_collected).toBe(100);
   const backup=await (await post('/api/backups/export',{})).json() as {path:string}; await post('/api/financial-events',{event_type:'cash_collected',amount_usd:900}); const restored=await post('/api/backups/restore',{name:backup.path.split('/').pop()}); expect(restored.status).toBe(200); expect(((await (await app.request('/api/ledger')).json()) as {cash_collected:number}).cash_collected).toBe(100);
   writeFileSync(join(dir,'unrelated.txt'),'unrelated'); Bun.spawnSync(['git','-C',dir,'add','unrelated.txt']);
   const rejected=await app.request('/api/profile',{method:'PUT',headers:{'Content-Type':'application/json','Origin':'https://example.invalid'},body:'{}'}); expect(rejected.status).toBe(403);
   const origin = join(dir, 'test-origin.git');
   expect(Bun.spawnSync(['git', 'init', '--bare', origin]).exitCode).toBe(0);
   expect(Bun.spawnSync(['git', '-C', dir, 'remote', 'add', 'origin', origin]).exitCode).toBe(0);
   const synced=await post('/api/workspace/git-sync',{summary:'test',push:true}); expect(synced.status).toBe(200);
   expect(await synced.json()).toMatchObject({ committed: true, pushed: true });
   expect(Bun.spawnSync(['git', '--git-dir', origin, 'log', '--all', '-1', '--format=%s']).stdout.toString().trim()).toBe('sync: test'); expect(Bun.spawnSync(['git','-C',dir,'log','-1','--format=%s']).exitCode).toBe(0); const committed=Bun.spawnSync(['git','-C',dir,'show','--pretty=','--name-only','HEAD']).stdout.toString(); expect(committed).not.toContain('unrelated.txt'); expect(Bun.spawnSync(['git','-C',dir,'diff','--cached','--name-only']).stdout.toString()).toContain('unrelated.txt');
   db.close();
  } finally {rmSync(dir,{recursive:true,force:true});}
 });
});

test('industry research reports saved results and enforces scoped prerequisites', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scope-api-research-'));
  const { db } = bootstrapWorkspace(dir);
  const fixture = {
    CLAUDE_BIN: join(import.meta.dir, 'fixtures', 'fake-claude.sh'),
    FAKE_CLAUDE_OUTPUT: join(dir, 'fixture.json'),
    FAKE_CLAUDE_ARGS: join(dir, 'args.txt'),
    FAKE_CLAUDE_PROMPT: join(dir, 'prompt.txt'),
  };
  const savedEnv = Object.fromEntries(Object.keys(fixture).map(key => [key, process.env[key]]));
  Object.assign(process.env, fixture);
  writeFileSync(fixture.FAKE_CLAUDE_OUTPUT, JSON.stringify({
    summary: 'No matches', industries: [], value_chain_nodes: [], buyer_segments: [],
    companies: [], opportunities: [], people: [], sources: [], claims: [], assessments: [],
    networking_orgs: [], events: [],
  }));

  const app = createApp(db, dir);
  const trigger = (playbook: string, input: Record<string, string> = {}) =>
    app.request('/api/runs/trigger', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playbook, input }),
    });
  const read = async (id: string) => {
    const response = await app.request(`/api/industries/${id}`);
    expect(response.status).toBe(200);
    const { industry } = await response.json() as {
      industry: { research: IndustryResearch };
    };
    return industry.research;
  };
  const expectCompleted = async (response: Response) => {
    expect(response.status).toBe(202);
    const { id } = await response.json() as { id: string };
    const getRun = db.query<{ status: string; target_ref: string | null }, [string]>(
      'SELECT status, target_ref FROM agent_runs WHERE id=?',
    );
    let run = getRun.get(id);
    for (let i = 0; i < 100 && (run?.status === 'queued' || run?.status === 'running'); i++) {
      await Bun.sleep(10);
      run = getRun.get(id);
    }
    expect(run?.status).toBe('completed');
    return run;
  };

  try {
    db.exec(`
      INSERT INTO industries(id, slug, name) VALUES ('research-a', 'research-a', 'Research A'), ('research-b', 'research-b', 'Research B');
      INSERT INTO industries(id, slug, name, research_depth) VALUES ('research-c', 'research-c', 'Research C', 'deep_dived');
      INSERT INTO agent_runs(id, playbook, status, user_input) VALUES
        ('legacy', 'localMarketHunt', 'completed', '{"industry":"Research C"}'),
        ('malformed', 'localMarketHunt', 'completed', 'legacy free text');
    `);
    const input = { industry_id: 'research-a' };
    expect(await read('research-a')).toEqual({
      scanned: false, deepDive: false, valueChainNodes: 0, localOpportunities: 0, localHuntCompleted: false, active: {},
    });
    const earlyDeepDive = await trigger('industryDeepDive', input);
    expect(earlyDeepDive.status).toBe(400);
    expect(await earlyDeepDive.json()).toMatchObject({ error: expect.stringMatching(/scan this industry/i) });

    // A saved deep dive without a map cannot start a scoped hunt.
    db.exec("UPDATE industries SET research_depth='deep_dived' WHERE id='research-a'");
    const earlyHunt = await trigger('localMarketHunt', input);
    expect(earlyHunt.status).toBe(400);
    expect(await earlyHunt.json()).toMatchObject({ error: expect.stringMatching(/value chain map/i) });
    expect(await read('research-a')).toMatchObject({ scanned: true, deepDive: true, valueChainNodes: 0 });

    expect((await expectCompleted(await trigger('localMarketHunt')))?.target_ref).toBeNull();
    expect(await read('research-b')).toMatchObject({ localHuntCompleted: false });

    db.exec(`
      INSERT INTO value_chain_nodes(id, industry_id, role_name) VALUES ('research-node', 'research-a', 'Supplier');
      INSERT INTO buyer_segments(id, industry_id, name) VALUES ('research-segment', 'research-a', 'Local suppliers');
      INSERT INTO companies(id, name, industry_id, buyer_segment_id, geographic_tier) VALUES
        ('local-research-company', 'Local buyer', NULL, 'research-segment', 2),
        ('national-research-company', 'National buyer', 'research-a', NULL, 4);
      INSERT INTO opportunities(id, company_id, title) VALUES
        ('local-research-opp', 'local-research-company', 'Local opportunity'),
        ('national-research-opp', 'national-research-company', 'National opportunity');
    `);
    expect((await expectCompleted(await trigger('localMarketHunt', input)))?.target_ref).toBe('research-a');

    const listed = await (await app.request('/api/industries')).json() as { id: string; research: IndustryResearch }[];
    const listResearch = (id: string) => listed.find(industry => industry.id === id)?.research;
    expect(listResearch('research-a')).toEqual({
      scanned: true, deepDive: true, valueChainNodes: 1, localOpportunities: 1, localHuntCompleted: true, active: {},
    });
    expect(listResearch('research-a')).toEqual(await read('research-a'));
    expect(listResearch('research-b')).toMatchObject({ localOpportunities: 0, localHuntCompleted: false });
    expect(listResearch('research-c')).toMatchObject({ localOpportunities: 0, localHuntCompleted: true });
  } finally {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('operator payloads reject forged metadata, invalid values, and malformed weights',()=>{
 expect(()=>parseOperatorMutation('companies',{name:'Firm',created_by:'agent'})).toThrow();
 expect(()=>parseOperatorMutation('financial_events',{event_type:'cash_collected',amount_usd:-5})).toThrow();
 expect(()=>parseOperatorMutation('events',{title:'Event',start_at:'2026-02-31T00:00:00Z'})).toThrow();
 expect(()=>parseOperatorMutation('events',{title:'Event',start_at:'2026-01-01T12:00:00Z',source_url:'javascript:alert(1)'})).toThrow();
 expect(()=>parseOperatorMutation('operator_profile',{scoring_weights:{industry_macro:{financial_health:1}}},{partial:true})).toThrow();
 expect(parseOperatorMutation('financial_events',{event_type:'cash_collected',amount_usd:100})).toEqual({event_type:'cash_collected',amount_usd:100});
});

test('invalid API mutations are rejected before persistence',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'scope-api-invalid-')); const {db}=bootstrapWorkspace(dir);
 try { const app=createApp(db,dir); const send=(path:string,data:unknown)=>app.request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  expect((await send('/api/pursuits',{name:'Forgery',created_by:'agent'})).status).toBe(400);
  expect((await send('/api/financial-events',{event_type:'cash_collected',amount_usd:-10})).status).toBe(400);
  expect((db.query('SELECT count(*) AS n FROM companies').get() as {n:number}).n).toBe(0);
  expect((db.query('SELECT count(*) AS n FROM financial_events').get() as {n:number}).n).toBe(0);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('restore rejects damaged or incompatible backups before replacing live data and accepts migrated legacy columns',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'scope-restore-safety-')); const {db}=bootstrapWorkspace(dir);
 try {
  const app=createApp(db,dir); const post=(path:string,data:unknown)=>app.request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result=await (await post('/api/pursuits',{name:'Protected lead',operator_notes:'Private'})).json() as {id:string};
  const backup=await (await post('/api/backups/export',{})).json() as {path:string};
  const verify=()=>{const row=db.query('SELECT name, operator_notes FROM companies WHERE id=?').get(result.id) as {name:string,operator_notes:string}|null; expect(row).toEqual({name:'Protected lead',operator_notes:'Private'});};
  const {Database}=await import('bun:sqlite');
  const emptyPath=join(dir,'backups','backup-1.sqlite'); new Database(emptyPath,{create:true}).close();
  expect((await post('/api/backups/restore',{name:'backup-1.sqlite'})).status).toBe(400); verify();
  writeFileSync(join(dir,'backups','backup-2.sqlite'),'not a database');
  expect((await post('/api/backups/restore',{name:'backup-2.sqlite'})).status).toBe(400); verify();
  const {copyFileSync}=await import('node:fs');
  const truncated=join(dir,'backups','backup-3.sqlite'); copyFileSync(backup.path,truncated);
  const partialDb=new Database(truncated); partialDb.exec('DROP TABLE people'); partialDb.close();
  expect((await post('/api/backups/restore',{name:'backup-3.sqlite'})).status).toBe(400); verify();
  const dangling=join(dir,'backups','backup-4.sqlite'); copyFileSync(backup.path,dangling);
  const danglingDb=new Database(dangling); danglingDb.exec("INSERT INTO people(id,full_name,company_id) VALUES('dangling','Unknown','missing')"); danglingDb.close();
  expect((await post('/api/backups/restore',{name:'backup-4.sqlite'})).status).toBe(400); verify();
  const missingProfile=join(dir,'backups','backup-6.sqlite'); copyFileSync(backup.path,missingProfile);
  const missingProfileDb=new Database(missingProfile); missingProfileDb.exec('DELETE FROM operator_profile'); missingProfileDb.close();
  expect((await post('/api/backups/restore',{name:'backup-6.sqlite'})).status).toBe(400); verify();
  const legacy=join(dir,'backups','backup-5.sqlite'); copyFileSync(backup.path,legacy);
  const legacyDb=new Database(legacy); legacyDb.exec('ALTER TABLE companies DROP COLUMN operator_locked_fields_json'); legacyDb.close();
  expect((await post('/api/backups/restore',{name:'backup-5.sqlite'})).status).toBe(200); verify();
  expect((db.query('SELECT operator_locked_fields_json FROM companies WHERE id=?').get(result.id) as {operator_locked_fields_json:string|null}).operator_locked_fields_json).toBeNull();
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('restore rejects conflicting external pack edits before replacing live records',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'scope-restore-conflict-')); const {db}=bootstrapWorkspace(dir);
 try {
  const app=createApp(db,dir); const post=(path:string,data:unknown)=>app.request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  expect((await post('/api/workspace/load-example',{})).status).toBe(200);
  const backup=await (await post('/api/backups/export',{})).json() as {path:string};
  const created=await (await post('/api/pursuits',{name:'Keep this lead'})).json() as {id:string};
  const profilePath=join(dir,'pack','profile.json'); const profile=JSON.parse(require('node:fs').readFileSync(profilePath,'utf8'));
  const original=Number(profile.spendable_bd_budget_usd); profile.spendable_bd_budget_usd=original+100; writeFileSync(profilePath,JSON.stringify(profile));
  db.query("UPDATE operator_profile SET spendable_bd_budget_usd=? WHERE id='default'").run(original+200);
  const response=await post('/api/backups/restore',{name:backup.path.split('/').pop()});
  expect(response.status).toBe(400);
  expect((db.query('SELECT name FROM companies WHERE id=?').get(created.id) as {name:string}).name).toBe('Keep this lead');
  expect((db.query("SELECT spendable_bd_budget_usd FROM operator_profile WHERE id='default'").get() as {spendable_bd_budget_usd:number}).spendable_bd_budget_usd).toBe(original+200);
  expect(JSON.parse(require('node:fs').readFileSync(profilePath,'utf8')).spendable_bd_budget_usd).toBe(original+100);
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});

test('restore preserves a nonconflicting external pack edit',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'scope-restore-pack-')); const {db}=bootstrapWorkspace(dir);
 try {
  const app=createApp(db,dir); const post=(path:string,data:unknown)=>app.request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  await post('/api/workspace/load-example',{});
  const backup=await (await post('/api/backups/export',{})).json() as {path:string};
  const profilePath=join(dir,'pack','profile.json'); const profile=JSON.parse(require('node:fs').readFileSync(profilePath,'utf8')); profile.headline='Updated externally'; writeFileSync(profilePath,JSON.stringify(profile));
  const response=await post('/api/backups/restore',{name:backup.path.split('/').pop()}); expect(response.status).toBe(200);
  expect((db.query("SELECT headline FROM operator_profile WHERE id='default'").get() as {headline:string}).headline).toBe('Updated externally');
  expect(JSON.parse(require('node:fs').readFileSync(profilePath,'utf8')).headline).toBe('Updated externally');
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});
