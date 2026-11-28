import { recordPackBaseline } from '../src/workspace/packReconcile';
import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootstrapWorkspace } from '../src/db/bootstrap';
import { openDatabase } from '../src/db/client';
import { upsertRecord } from '../src/db/upsert';
import { exportWorkspaceState } from '../src/workspace/sync';
import { buildPromptContext } from '../src/codex/promptContext';
import { buildAdaptiveMemoryPromptBlock } from '../src/codex/memory';
const paths:string[]=[];
function workspace(profile:Record<string,unknown>,capability:string) {const p=mkdtempSync(join(tmpdir(),'scope-')); paths.push(p); mkdirSync(join(p,'pack')); writeFileSync(join(p,'pack/profile.json'),JSON.stringify(profile)); writeFileSync(join(p,'pack/capabilities.json'),JSON.stringify([{name:capability,category:'advisory',kind:'delivery',proficiency:5}])); return p;}
afterEach(()=>{ for(const p of paths.splice(0)) rmSync(p,{recursive:true,force:true}); });
test('workspace context adapts to different professions and geography, with locked edits and roundtrip hydration',()=>{
  const first=workspace({name:'Morgan',home_city:'Cedar Falls',home_state:'IA',origin_zip:'50613',home_region_label:'Cedar Valley',tier1_cities:['Cedar Falls'],spendable_bd_budget_usd:900},'Workflow redesign');
  const second=workspace({name:'Jo',home_city:'Reno',home_state:'NV',origin_zip:'89501',home_region_label:'Northern Nevada',tier1_cities:['Reno'],spendable_bd_budget_usd:300},'Healthcare operations');
  const a=bootstrapWorkspace(first); const b=bootstrapWorkspace(second);
  expect(buildPromptContext(a.db)).toContain('Cedar Valley'); expect(buildPromptContext(a.db)).toContain('Workflow redesign'); expect(buildPromptContext(b.db)).toContain('Healthcare operations'); expect(buildPromptContext(b.db)).not.toContain('Cedar Valley');
  const id=upsertRecord(a.db,'companies',{name:'Example Works',website:'https://www.example.org',city:'Cedar Falls'},'agent');
  expect(upsertRecord(a.db,'companies',{name:'Example Works',website:'http://example.org',city:'Cedar Falls'},'agent')).toBe(id);
  upsertRecord(a.db,'companies',{id,name:'Example Works',operator_status:'dismissed',dismissal_reason:'No budget',operator_notes:'Private'},'operator');
  upsertRecord(a.db,'companies',{id,name:'Overwritten',operator_notes:'stolen'},'agent');
  const row=a.db.query('SELECT * FROM companies WHERE id=?').get(id) as Record<string,unknown>;
  expect(row.name).toBe('Example Works'); expect(row.operator_notes).toBe('Private'); expect(row.operator_locked).toBe(1);
  expect(buildAdaptiveMemoryPromptBlock(a.db)).toContain('No budget');
  exportWorkspaceState(a.db,first);
  for (const name of ['profile.json','capabilities.json','offerings.json']) {
    const packed=JSON.parse(readFileSync(join(first,'pack',name),'utf8')) as Record<string,unknown> | Record<string,unknown>[];
    for (const item of Array.isArray(packed) ? packed : [packed]) { expect(item).not.toHaveProperty('created_by'); expect(item).not.toHaveProperty('run_id'); expect(item).not.toHaveProperty('created_at'); }
  }
  a.db.close(); b.db.close();
  rmSync(join(first,'db'),{recursive:true,force:true}); const restored=bootstrapWorkspace(first);
  expect((restored.db.query('SELECT * FROM companies WHERE id=?').get(id) as Record<string,unknown>).operator_notes).toBe('Private');
  expect(readFileSync(join(first,'state','companies.jsonl'),'utf8')).toContain('Example Works');
  expect((restored.db.query('SELECT count(*) as n FROM search_fts WHERE search_fts MATCH ?').get('Example') as {n:number}).n).toBeGreaterThan(0); restored.db.close();
  rmSync(join(first,'db'),{recursive:true,force:true}); openDatabase(join(first,'db','opportunity_scope.sqlite')).close();
  const interrupted=bootstrapWorkspace(first); expect((interrupted.db.query('SELECT name FROM companies WHERE id=?').get(id) as {name:string}).name).toBe('Example Works'); interrupted.db.close();
});
test('agent writes cannot replace initialized budget or private event and relationship edits',()=>{
  const p=workspace({name:'Pat',home_city:'Boise',home_state:'ID',origin_zip:'83702',spendable_bd_budget_usd:500},'Operations'); const {db}=bootstrapWorkspace(p);
  upsertRecord(db,'operator_profile',{id:'default',spendable_bd_budget_usd:999999},'agent');
  expect((db.query("SELECT spendable_bd_budget_usd FROM operator_profile WHERE id='default'").get() as {spendable_bd_budget_usd:number}).spendable_bd_budget_usd).toBe(500);
  const person=upsertRecord(db,'people',{full_name:'Private Contact',private_notes:'Met personally'},'operator');
  const relation=upsertRecord(db,'relationships',{from_person_id:'operator',to_person_id:person,path_status:'possible',context_notes:'Private path'},'operator');
  const event=upsertRecord(db,'events',{title:'Private event',start_at:'2030-01-01T00:00:00Z',debrief_notes:'Private notes'},'operator');
  upsertRecord(db,'relationships',{id:relation,path_status:'intro_made',context_notes:'Invented'},'agent'); upsertRecord(db,'events',{id:event,debrief_notes:'Overwritten'},'agent');
  expect((db.query('SELECT path_status FROM relationships WHERE id=?').get(relation) as {path_status:string}).path_status).toBe('possible');
  expect((db.query('SELECT debrief_notes FROM events WHERE id=?').get(event) as {debrief_notes:string}).debrief_notes).toBe('Private notes'); db.close();
});
test('company domain conflicts cannot redirect operator edits, and thesis edits export',()=>{
 const p=workspace({name:'Sam',home_city:'Omaha',home_state:'NE',origin_zip:'68102'},'Strategy'); const {db}=bootstrapWorkspace(p);
 const a=upsertRecord(db,'companies',{name:'First',website:'https://first.example'},'operator');
 const b=upsertRecord(db,'companies',{name:'Second',website:'https://second.example'},'operator');
 expect(()=>upsertRecord(db,'companies',{id:a,website:'https://second.example',operator_notes:'Wrong company'},'operator')).toThrow();
 expect((db.query('SELECT operator_notes FROM companies WHERE id=?').get(b) as {operator_notes:string|null}).operator_notes).toBeNull();
 upsertRecord(db,'operator_profile',{id:'default',operator_thesis_md:'# New thesis\n'},'operator'); exportWorkspaceState(db,p);
 expect(readFileSync(join(p,'pack/operator_thesis.md'),'utf8')).toBe('# New thesis\n'); db.close();
});
test('locked fields, including explicitly cleared fields, survive enrichment and hydration',()=>{
 const p=workspace({name:'Drew',home_city:'Salem',home_state:'OR',origin_zip:'97301'},'Advisory'); const {db}=bootstrapWorkspace(p);
 const id=upsertRecord(db,'companies',{name:'Known company',operator_notes:'Private',website:null,city:null},'operator');
 upsertRecord(db,'companies',{id,name:'Rewritten name',website:'https://example.invalid',city:'Invented',financial_health_signal:'stable',why_now_summary:'Public fact',operator_notes:'overwrite'},'agent');
 let row=db.query('SELECT * FROM companies WHERE id=?').get(id) as Record<string,unknown>;
 expect(row.name).toBe('Known company'); expect(row.website).toBeNull(); expect(row.normalized_domain).toBeNull(); expect(row.city).toBeNull(); expect(row.operator_notes).toBe('Private'); expect(row.financial_health_signal).toBe('stable'); expect(row.why_now_summary).toBe('Public fact');
 upsertRecord(db,'companies',{id,operator_status:'pinned'},'operator');
 upsertRecord(db,'companies',{id,financial_health_signal:'strained',why_now_summary:'Leadership changed',growth_signals:['Layoffs announced'],revenue_band:'Undisclosed'},'agent');
 upsertRecord(db,'companies',{id,operator_status:'dismissed',financial_health_signal:'unknown',why_now_summary:null,growth_signals:[]},'agent');
 row=db.query('SELECT * FROM companies WHERE id=?').get(id) as Record<string,unknown>;
 expect(row).toMatchObject({operator_status:'pinned',financial_health_signal:'strained',why_now_summary:'Leadership changed',growth_signals_json:'["Layoffs announced"]',revenue_band:'Undisclosed'});
 const industry=upsertRecord(db,'industries',{name:'Field Services',slug:'field-services',operating_margin_pct:9,research_depth:'deep_dived'},'agent');
 upsertRecord(db,'industries',{id:industry,operating_margin_pct:null,research_depth:'scanned'},'agent');
 expect(db.query('SELECT operating_margin_pct,research_depth FROM industries WHERE id=?').get(industry)).toEqual({operating_margin_pct:9,research_depth:'deep_dived'});
 upsertRecord(db,'companies',{id,revenue_band:null},'operator'); upsertRecord(db,'companies',{id,revenue_band:'Fabricated'},'agent'); expect((db.query('SELECT revenue_band FROM companies WHERE id=?').get(id) as {revenue_band:string|null}).revenue_band).toBeNull();
 exportWorkspaceState(db,p); db.close(); rmSync(join(p,'db'),{recursive:true,force:true}); const hydrated=bootstrapWorkspace(p);
 upsertRecord(hydrated.db,'companies',{id,city:'Still fabricated',revenue_band:'Still fabricated',employee_band:'10-20'},'agent'); row=hydrated.db.query('SELECT * FROM companies WHERE id=?').get(id) as Record<string,unknown>;
 expect(row.city).toBeNull(); expect(row.revenue_band).toBeNull(); expect(row.employee_band).toBe('10-20'); hydrated.db.close();
});
test('preexisting locked rows without field metadata remain completely protected',()=>{
 const p=workspace({name:'Lane',home_city:'Wichita',home_state:'KS',origin_zip:'67201'},'Operations'); const {db}=bootstrapWorkspace(p);
 const id=upsertRecord(db,'companies',{name:'Legacy',operator_notes:'Protected'},'operator');
 db.query('UPDATE companies SET operator_locked_fields_json=NULL WHERE id=?').run(id);
 upsertRecord(db,'companies',{id,city:'New city',operator_notes:'Replace'},'agent');
 upsertRecord(db,'companies',{id,operator_notes:'New private note'},'operator');
 upsertRecord(db,'companies',{id,city:'Still not allowed'},'agent');
 const row=db.query('SELECT * FROM companies WHERE id=?').get(id) as Record<string,unknown>; expect(row.city).toBeNull(); expect(row.operator_notes).toBe('New private note'); expect(row.operator_locked_fields_json).toBeNull(); db.close();
});
test('external pack edits are reconciled on restart and when hydrating state',()=>{
 const p=workspace({name:'River',home_city:'Dover',home_state:'DE',origin_zip:'19901',spendable_bd_budget_usd:400},'Planning');
 let active=bootstrapWorkspace(p); const capability=active.db.query('SELECT id FROM operator_capabilities WHERE name=?').get('Planning') as {id:string}; active.db.close();
 const profilePath=join(p,'pack/profile.json');
 const profile=JSON.parse(readFileSync(profilePath,'utf8'));
 delete profile.prefer_owner_led_buyers;
 writeFileSync(profilePath,JSON.stringify(profile));
 recordPackBaseline(p);
 profile.spendable_bd_budget_usd=725;
 profile.prefer_owner_led_buyers=true;
 writeFileSync(profilePath,JSON.stringify(profile));
 const capabilities=JSON.parse(readFileSync(join(p,'pack/capabilities.json'),'utf8')); capabilities[0].evidence_summary='Updated directly in pack'; writeFileSync(join(p,'pack/capabilities.json'),JSON.stringify(capabilities));
 writeFileSync(join(p,'pack/operator_thesis.md'),'Externally edited thesis');
 active=bootstrapWorkspace(p); expect((active.db.query("SELECT spendable_bd_budget_usd,operator_thesis_md,prefer_owner_led_buyers FROM operator_profile WHERE id='default'").get() as Record<string,unknown>)).toMatchObject({spendable_bd_budget_usd:725,operator_thesis_md:'Externally edited thesis',prefer_owner_led_buyers:1});
 expect((active.db.query('SELECT evidence_summary FROM operator_capabilities WHERE id=?').get(capability.id) as {evidence_summary:string}).evidence_summary).toBe('Updated directly in pack'); active.db.close();
 rmSync(join(p,'db'),{recursive:true,force:true}); rmSync(join(p,'runs'),{recursive:true,force:true});
 profile.spendable_bd_budget_usd=830; writeFileSync(join(p,'pack/profile.json'),JSON.stringify(profile));
 active=bootstrapWorkspace(p); expect((active.db.query("SELECT spendable_bd_budget_usd FROM operator_profile WHERE id='default'").get() as {spendable_bd_budget_usd:number}).spendable_bd_budget_usd).toBe(830); active.db.close();
});
test('generated pursuit briefs are removed after losing the local runtime manifest',()=>{
 const p=workspace({name:'Lee'},'Advisory'); const {db}=bootstrapWorkspace(p);
 const id=upsertRecord(db,'companies',{name:'Sample firm',operator_status:'pinned'},'operator'); exportWorkspaceState(db,p);
 const files=require('node:fs').readdirSync(join(p,'briefs/pursuits')) as string[]; expect(files).toHaveLength(1);
 writeFileSync(join(p,'briefs/pursuits','handwritten.md'),'Personal notes'); rmSync(join(p,'runs','brief-manifest.json'));
 upsertRecord(db,'companies',{id,operator_status:'dismissed'},'operator'); exportWorkspaceState(db,p);
 expect(require('node:fs').readdirSync(join(p,'briefs/pursuits'))).toEqual(['handwritten.md']); db.close();
});
test('export does not erase pack edits made while the app is running',()=>{
 const p=workspace({name:'Avery',spendable_bd_budget_usd:100},'Planning'); const {db}=bootstrapWorkspace(p);
 const profile=JSON.parse(readFileSync(join(p,'pack/profile.json'),'utf8')); profile.spendable_bd_budget_usd=222; writeFileSync(join(p,'pack/profile.json'),JSON.stringify(profile));
 upsertRecord(db,'companies',{name:'New lead'},'operator'); exportWorkspaceState(db,p);
 expect((db.query("SELECT spendable_bd_budget_usd FROM operator_profile WHERE id='default'").get() as {spendable_bd_budget_usd:number}).spendable_bd_budget_usd).toBe(222);
 expect(JSON.parse(readFileSync(join(p,'pack/profile.json'),'utf8')).spendable_bd_budget_usd).toBe(222); db.close();
});

test('pack reconciliation merges independent edits and rejects conflicting changes without losing either',()=>{
 const p=workspace({name:'Sam',headline:'Original',spendable_bd_budget_usd:100},'Planning'); const {db}=bootstrapWorkspace(p);
 try {
  const file=join(p,'pack/profile.json'); const profile=JSON.parse(readFileSync(file,'utf8')); profile.headline='New headline'; writeFileSync(file,JSON.stringify(profile));
  upsertRecord(db,'operator_profile',{id:'default',spendable_bd_budget_usd:200},'operator'); exportWorkspaceState(db,p);
  expect(db.query("SELECT headline,spendable_bd_budget_usd FROM operator_profile WHERE id='default'").get()).toMatchObject({headline:'New headline',spendable_bd_budget_usd:200});
  const updated=JSON.parse(readFileSync(file,'utf8')); updated.spendable_bd_budget_usd=300; writeFileSync(file,JSON.stringify(updated));
  upsertRecord(db,'operator_profile',{id:'default',spendable_bd_budget_usd:250},'operator');
  expect(()=>exportWorkspaceState(db,p)).toThrow('Conflicting workspace pack edit');
  expect((db.query("SELECT spendable_bd_budget_usd FROM operator_profile WHERE id='default'").get() as {spendable_bd_budget_usd:number}).spendable_bd_budget_usd).toBe(250);
  expect(JSON.parse(readFileSync(file,'utf8')).spendable_bd_budget_usd).toBe(300);
 } finally {db.close();}
});
test('pack offering identity uses IDs and never rebinds referenced opportunities by position',()=>{
 const p=workspace({name:'Sam'},'Planning');
 writeFileSync(join(p,'pack/offerings.json'),JSON.stringify([{name:'Original',offering_type:'project_service'}]));
 const {db}=bootstrapWorkspace(p);
 try {
  const original=db.query("SELECT id FROM commercial_offerings WHERE name='Original'").get() as {id:string};
  upsertRecord(db,'opportunities',{title:'Work',offering_id:original.id},'operator'); exportWorkspaceState(db,p);
  const file=join(p,'pack/offerings.json'); const exported=JSON.parse(readFileSync(file,'utf8')) as {id:string,name:string,offering_type:string}[];
  expect(exported[0]?.id).toBe(original.id);
  writeFileSync(file,JSON.stringify([{name:'Replacement',offering_type:'project_service'}]));
  expect(()=>exportWorkspaceState(db,p)).toThrow('an opportunity references it');
  expect(db.query("SELECT name FROM commercial_offerings WHERE id=?").get(original.id)).toMatchObject({name:'Original'});
  expect((db.query("SELECT offering_id FROM opportunities WHERE title='Work'").get() as {offering_id:string}).offering_id).toBe(original.id);
  writeFileSync(file,JSON.stringify([{...exported[0],name:'Explicit rename'}])); exportWorkspaceState(db,p);
  expect(db.query("SELECT name FROM commercial_offerings WHERE id=?").get(original.id)).toMatchObject({name:'Explicit rename'});
 } finally {db.close();}
});
test('hydration rejects incomplete or orphaned state without accepting partial rows',()=>{
 const p=workspace({name:'Casey'},'Strategy'); const active=bootstrapWorkspace(p);
 upsertRecord(active.db,'companies',{id:'real',name:'Original'},'operator'); exportWorkspaceState(active.db,p); active.db.close();
 writeFileSync(join(p,'state/opportunities.jsonl'),JSON.stringify({id:'orphan',company_id:'missing',title:'Invalid'})+'\n');
 rmSync(join(p,'db'),{recursive:true,force:true});
 expect(()=>bootstrapWorkspace(p)).toThrow('Workspace state contains invalid references');
 const db=openDatabase(join(p,'db/opportunity_scope.sqlite'));
 expect((db.query('SELECT count(*) AS count FROM companies').get() as {count:number}).count).toBe(0);
 expect((db.query('SELECT count(*) AS count FROM opportunities').get() as {count:number}).count).toBe(0); db.close();
});
test('company identity does not conflate states or retain a cleared website domain',()=>{
 const p=workspace({name:'Jordan'},'Advisory'); const {db}=bootstrapWorkspace(p);
 const first=upsertRecord(db,'companies',{name:'Acme',city:'Springfield',state:'IL'},'operator');
 const second=upsertRecord(db,'companies',{name:'Acme',city:'Springfield',state:'MA'},'operator');
 expect(second).not.toBe(first);
 const third=upsertRecord(db,'companies',{name:'Acme',city:'Springfield',state:'IL',website:'https://one.example'},'operator'); expect(third).toBe(first);
 const fourth=upsertRecord(db,'companies',{name:'Acme',city:'Springfield',state:'IL',website:'https://two.example'},'operator'); expect(fourth).not.toBe(first);
 expect((db.query('SELECT state FROM companies WHERE id=?').get(first) as {state:string}).state).toBe('IL');
 const a=upsertRecord(db,'companies',{name:'First',website:'https://example.org'},'operator');
 upsertRecord(db,'companies',{id:a,website:null},'operator');
 expect(db.query('SELECT website,normalized_domain FROM companies WHERE id=?').get(a)).toMatchObject({website:null,normalized_domain:null});
 upsertRecord(db,'companies',{id:a,website:'https://example.org'},'agent');
 expect(db.query('SELECT website,normalized_domain FROM companies WHERE id=?').get(a)).toMatchObject({website:null,normalized_domain:null});
 const b=upsertRecord(db,'companies',{name:'Second',website:'https://example.org'},'operator');
 expect(b).not.toBe(a); expect((db.query('SELECT name FROM companies WHERE id=?').get(a) as {name:string}).name).toBe('First'); db.close();
});

test('fresh hydration repairs historical duplicate identities and preserves their references',()=>{
  const p=workspace({name:'Sam'},'Advisory');
  writeFileSync(join(p,'pack/local_orgs.json'),JSON.stringify([{name:'Regional Guild',city:'Metro',state:'XY',website:'https://guild.example'}]));
  writeFileSync(join(p,'pack/industries.json'),JSON.stringify([{name:'Specialty Services',slug:'specialty-services',naics_codes:['541330'],aliases:['Specialist Services']}]));
  const {db}=bootstrapWorkspace(p);
  const org=db.query("SELECT id FROM networking_orgs WHERE name='Regional Guild'").get() as {id:string};
  const industry=db.query("SELECT id FROM industries WHERE slug='specialty-services'").get() as {id:string};
  db.query("UPDATE industries SET slug='legacy-canonical-slug' WHERE id=?").run(industry.id);
  db.query("INSERT INTO networking_orgs(id,name,website,city,state,buyer_density_score) VALUES('duplicate-org','Regional Guild','https://www.guild.example/','Metro','XY',4)").run();
  db.query("INSERT INTO industries(id,name,slug,operating_margin_pct,research_depth) VALUES('duplicate-industry','Specialist Services','specialist-services',8,'deep_dived')").run();
  db.query("INSERT INTO events(id,title,org_id,start_at) VALUES('legacy-event','Guild Meetup','duplicate-org','2030-02-03T12:00:00-05:00')").run();
  db.query("INSERT INTO events(id,title,org_id,start_at,verified_at) VALUES('duplicate-event','Guild Meetup',NULL,'2030-02-03T17:00:00.000Z','2030-02-01')").run();
  upsertRecord(db,'events',{id:'orphan-event',title:'Guild Training',start_at:'2030-02-04T17:00:00Z',source_url:'https://events.guild.example/train'},'agent');
  upsertRecord(db,'meetings',{id:'event-meeting',event_id:'duplicate-event',raw_notes:'Met at the guild'},'operator');
  upsertRecord(db,'companies',{id:'firm',name:'Test Firm',industry_id:'duplicate-industry'},'agent');
  upsertRecord(db,'claims',{id:'claim',statement:'Margin recorded'},'agent');
  upsertRecord(db,'evidence_links',{id:'old-link',claim_id:'claim',subject_type:'industry',subject_id:'duplicate-industry'},'agent');
  exportWorkspaceState(db,p);
  db.close();
  rmSync(join(p,'db'),{recursive:true});
  rmSync(join(p,'runs'),{recursive:true});
  const restored=bootstrapWorkspace(p).db;
  try {
    expect(restored.query('SELECT id,buyer_density_score FROM networking_orgs').all()).toEqual([{id:org.id,buyer_density_score:4}]);
    expect(restored.query('SELECT DISTINCT org_id FROM events').all()).toEqual([{org_id:org.id}]);
    expect(restored.query("SELECT id FROM events WHERE title='Guild Meetup'").all()).toHaveLength(1);
    const meeting=restored.query("SELECT event_id FROM meetings WHERE id='event-meeting'").get() as {event_id:string};
    expect(upsertRecord(restored,'events',{title:'Guild Meetup',org_id:org.id,start_at:'2030-02-03T18:00:00+01:00'},'agent')).toBe(meeting.event_id);
    expect(restored.query('SELECT industry_id FROM companies').get()).toEqual({industry_id:industry.id});
    expect(restored.query('SELECT id,operating_margin_pct,research_depth FROM industries').all()).toEqual([{id:industry.id,operating_margin_pct:8,research_depth:'deep_dived'}]);
    expect(upsertRecord(restored,'evidence_links',{id:'new-link',claim_id:'claim',subject_type:'industry',subject_id:industry.id},'agent')).toBe('old-link');
    expect(restored.query('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { restored.close(); }
});

test('research name variants reuse the organization and event already on record',()=>{
  const p=workspace({name:'Sam'},'Advisory');
  writeFileSync(join(p,'pack/local_orgs.json'),JSON.stringify([{name:'Regional Builders Guild (RBG) — Metro Chapter',city:'Metro',state:'XY',website:'https://www.guild.example'}]));
  const {db}=bootstrapWorkspace(p);
  try {
    const org=db.query('SELECT id,name FROM networking_orgs').get() as {id:string,name:string};
    expect(upsertRecord(db,'networking_orgs',{name:'Regional Builders Guild',website:'https://guild.example/',city:'Metro',state:'XY',buyer_density_score:4},'agent')).toBe(org.id);
    expect(db.query('SELECT name,buyer_density_score FROM networking_orgs').all()).toEqual([{name:org.name,buyer_density_score:4}]);
    // The same site in another area, or under an unrelated name, is a different organization.
    expect(upsertRecord(db,'networking_orgs',{name:'Regional Builders Guild',website:'https://guild.example/',city:'Elsewhere',state:'ZZ'},'agent')).not.toBe(org.id);
    const fund=upsertRecord(db,'networking_orgs',{name:'Guild Scholarship Fund',website:'https://guild.example/',city:'Metro',state:'XY'},'agent');
    expect(fund).not.toBe(org.id);
    const meeting={title:'Council Meeting',city:'Metro',state:'XY'};
    const event=upsertRecord(db,'events',{...meeting,org_id:org.id,start_at:'2030-03-04T17:30:00Z',source_url:'https://www.guild.example/calendar?date=03/04/2030&id=7'},'agent');
    expect(upsertRecord(db,'events',{...meeting,org_id:fund,start_at:'2030-03-04T11:30:00-06:00',source_url:'https://guild.example/calendar?date=2030-03-04&id=7'},'agent')).toBe(event);
    expect(upsertRecord(db,'events',{...meeting,org_id:fund,start_at:'2030-03-04T17:30:00Z',source_url:'https://elsewhere.example/7'},'agent')).not.toBe(event);
  } finally { db.close(); }
});
