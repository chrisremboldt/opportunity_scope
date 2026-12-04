import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bootstrapWorkspace } from '../src/db/bootstrap';
import { upsertRecord } from '../src/db/upsert';
import { createRunner } from '../src/codex/runner';
import { agentHealth, claudeHealth, executeClaudeWithMeta, resolveSearchRedirects, toCodexJsonSchema } from '../src/codex/adapter';
import { fetchCensusCbp, fetchCensusCbpForScope } from '../src/ingest/censusCbp';
import { runScopeCli } from '../src/cli/scope';
import { handleMcpRequest, MCP_TOOLS } from '../src/mcp/server';
import { Hono } from 'hono';
import { buildRouteContext } from '../src/server/routes/context';
import { registerOmnibarRoutes } from '../src/server/routes/omnibar';
import { registerPursuitRoutes } from '../src/server/routes/pursuits';
import { registerBriefingRoutes } from '../src/server/routes/briefing';

const saved = Object.fromEntries(['CLAUDE_BIN','FAKE_CLAUDE_OUTPUT','FAKE_CLAUDE_ARGS','FAKE_CLAUDE_PROMPT','SCOPE_AGENT_PROVIDER','CODEX_BIN','CODEX_API_KEY','FAKE_CODEX_OUTPUT','FAKE_CODEX_ARGS','FAKE_CODEX_PROMPT','FAKE_CODEX_FAIL_ONCE_FILE','AGY_BIN','AGY_MODEL','FAKE_AGY_OUTPUT','FAKE_AGY_ARGS','FAKE_AGY_PROMPT','FAKE_AGY_SIGNED_OUT','FAKE_AGY_DENY_WEB','FAKE_AGY_QUOTA','FAKE_AGY_FAIL_ONCE_FILE'].map(key=>[key,process.env[key]]));
afterEach(()=>{ for (const [k,v] of Object.entries(saved)) if(v===undefined) delete process.env[k]; else process.env[k]=v; });
const research = () => ({ summary:'Found a cited lead', sources:[{title:'Company site',url:'https://example.com/about',publisher:'Example',source_category:'company_site',excerpt:'Example Works operates locally from Metro, XY.'}], industries:[], value_chain_nodes:[], buyer_segments:[], companies:[{operator_assertion:null as string | null,name:'Example Works',website:'https://example.com',city:'Metro',state:'XY',industry_name:null,buyer_segment_name:null,geographic_tier:null,estimated_drive_minutes:null,ownership_type:'unknown',employee_band:null,growth_signals:[],systems_or_ops_notes:null,facility_role:'operating_site_unknown_authority',local_purchasing_authority:'unknown',revenue_band:null,financial_health_signal:'unknown',why_now_summary:'Possible demand',disconfirming_notes:'Budget unverified',source_url:'https://example.com/about'}], people:[], opportunities:[], networking_orgs:[], events:[], claims:[{statement:'The company operates locally',claim_type:'observed_fact',polarity:'supporting',source_url:'https://example.com/about',subject_type:'company',subject_name:'Example Works'}], assessments:[] });
const onboarding = { summary:'Workspace ready', profile:{name:'Sample',headline:null,bio_summary:'Operations',sales_background:null,domain_and_delivery_background:null,home_city:'Metro',home_state:'XY',home_country:'US',origin_zip:'11111',home_region_label:'Metro Region',cbsa_code:null,tier1_cities:['Metro'],tier2_cities:[],tier3_cities:[],min_engagement_usd:1,target_engagement_usd:2,spendable_bd_budget_usd:3},capabilities:[{name:'Operations',category:'operations',kind:'delivery',proficiency:4,evidence_summary:null,transferable_to:null}],offerings:[],local_orgs:[],sources:[] };
function setup() {
  const workspace=mkdtempSync(join(tmpdir(),'scope-claude-'));
  // An operator's own .env must not choose the provider under test.
  process.env.SCOPE_AGENT_PROVIDER='auto'; delete process.env.CODEX_BIN;
  // Health probes every runner; a machine with a real Antigravity CLI must not be contacted by tests.
  process.env.AGY_BIN=resolve('tests/fixtures/fake-agy.sh');
  process.env.CLAUDE_BIN=resolve('tests/fixtures/fake-claude.sh');
  process.env.FAKE_CLAUDE_OUTPUT=join(workspace,'fixture.json');
  process.env.FAKE_CLAUDE_ARGS=join(workspace,'args.txt');
  process.env.FAKE_CLAUDE_PROMPT=join(workspace,'prompt.txt');
  const {db}=bootstrapWorkspace(workspace);
  return {workspace,db,runner:createRunner(db,workspace)};
}
function setOutput(value: unknown) { writeFileSync(process.env.FAKE_CLAUDE_OUTPUT!,JSON.stringify(value)); }

describe('Claude adapter and autonomous runner',()=>{
  test('structured flags, context, progress, direct writes, and sync for onboarding and research',async()=>{
    const {workspace,db,runner}=setup();
    const events:string[]=[]; runner.subscribe(event=>events.push(event.type));
    setOutput(onboarding);
    const setupId=runner.trigger('onboardingBootstrap',{name:'User',home_city:'Metro',home_state:'XY',origin_zip:'11111',min_engagement_usd:100,target_engagement_usd:200,spendable_bd_budget_usd:300});
    await runner.wait(setupId);
    expect((db.query('SELECT status, tokens_used FROM agent_runs WHERE id=?').get(setupId) as {status:string,tokens_used:number})).toEqual({status:'completed',tokens_used:200});
    expect((db.query("SELECT spendable_bd_budget_usd FROM operator_profile WHERE id='default'").get() as {spendable_bd_budget_usd:number}).spendable_bd_budget_usd).toBe(300);
    upsertRecord(db,'companies',{name:'Pinned example',operator_status:'pinned'},'operator');
    for (const name of ['localMarketHunt','customMission','noteCaptureEnrich']) { setOutput(research()); const id=runner.trigger(name,{text:'Research this market'}); await runner.wait(id); expect((db.query('SELECT status FROM agent_runs WHERE id=?').get(id) as {status:string}).status).toBe('completed'); }
    const args=readFileSync(process.env.FAKE_CLAUDE_ARGS!,'utf8');
    for(const flag of ['-p','stream-json','--json-schema','--no-session-persistence','--strict-mcp-config','--setting-sources','--disable-slash-commands','--permission-mode','dontAsk','WebSearch,WebFetch,Read,Glob,Grep']) expect(args).toContain(flag);
    expect(args).not.toContain('Bash');
    const prompt=readFileSync(process.env.FAKE_CLAUDE_PROMPT!,'utf8');
    for (const block of ['<operator_context>','<geography_context>','<adaptive_memory>','<workspace_snapshot>','Metro','Operations','Pinned example']) expect(prompt).toContain(block);
    expect(events).toContain('progress'); expect(events).toContain('completed');
    expect(db.query("SELECT id FROM companies WHERE name='Example Works'").get()).toBeTruthy();
    expect(db.query('SELECT id FROM evidence_links').get()).toBeTruthy();
    expect(existsSync(join(workspace,'state','companies.jsonl'))).toBe(true);
    expect(existsSync(join(workspace,'briefs','TODAY.md'))).toBe(true);
    const savedSource=db.query("SELECT excerpt_path FROM sources WHERE url='https://example.com/about'").get() as {excerpt_path:string|null};
    expect(savedSource.excerpt_path).toMatch(/^excerpts\/[a-f0-9]+\.txt$/);
    expect(readFileSync(join(workspace,savedSource.excerpt_path!),'utf8')).toContain('Example Works operates locally');
    expect(args).toContain('--effort\nmedium');
    db.close();
  });
  test('links successive firsthand notes to the dossier, records approval and schedules the stated follow-up', async () => {
    const { workspace, db, runner } = setup();
    try {
      const app = new Hono();
      const context = buildRouteContext(db, workspace, runner);
      registerOmnibarRoutes(app, context);
      registerPursuitRoutes(app, context);
      registerBriefingRoutes(app, context);
      const id = upsertRecord(db, 'companies', {
        name: 'Example Works', website: 'https://example.com', operator_status: 'pinned', operator_notes: 'My existing note',
      }, 'operator');
      const output = research();
      output.sources[0]!.excerpt = 'Dana Lake is the Chief Executive Officer of Example Works.';
      const fixture = {
        ...output,
        people: [{
          operator_assertion: null, full_name: 'Dana Lake', role_title: 'Chief Executive Officer', role_category: 'exec_ops',
          company_name: 'Example Works', is_local_market: null, purchasing_authority: 'unknown',
          public_profile_url: null, source_url: 'https://example.com/about',
        }],
      };
      const first = {
        company_name: 'Example Works', company_quote: "Example Works' CEO",
        contact_name: 'Dana Lake', contact_role: 'CEO', direct_contact_quote: "Had lunch with Example Works' CEO",
        meeting_type: 'coffee_in_person', opportunity_title: null,
        confirmed_pain_quotes: ['manual scheduling blocks new jobs'], budget_authority_quote: null, approved_budget: null,
        follow_up: { action_quote: 'Send a proposal', due_date: '2099-11-30', due_date_quote: 'Nov 30, 2099' },
      };
      const capture = async (text: string, field_note: unknown) => {
        setOutput({ ...fixture, field_note });
        const response = await app.request('/api/omnibar/dispatch', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
        });
        expect(response.status).toBe(202);
        const run = await response.json() as { id: string; mode: string };
        expect(run.mode).toBe('note');
        expect(db.query('SELECT raw_notes FROM meetings WHERE id=?').get(run.id)).toEqual({ raw_notes: text });
        await runner.wait(run.id);
        expect(db.query('SELECT status FROM agent_runs WHERE id=?').get(run.id)).toEqual({ status: 'completed' });
      };
      await capture('Had lunch with Example Works’ CEO. She confirmed manual scheduling blocks new jobs. Send a proposal by Nov 30, 2099.', first);
      const assessment = () => db.query('SELECT score_0_to_100, coverage_0_to_1 FROM assessments WHERE subject_id=?').get(id) as {
        score_0_to_100: number; coverage_0_to_1: number;
      };
      const before = assessment();
      await capture('Called Dana Lake at Example Works. She approved a $15k diagnostic.', {
        ...first, company_quote: 'Example Works', contact_role: null, direct_contact_quote: 'Called Dana Lake',
        meeting_type: 'phone_video', confirmed_pain_quotes: [], follow_up: null,
        approved_budget: { quote: 'approved a $15k diagnostic', amount_usd: 15000 },
      });
      const dossier = await (await app.request('/api/pursuits/' + id + '/dossier')).json() as {
        meetings: { approved_budget_usd: number | null; confirmed_pains_json: string | null }[];
        relationships: { path_status: string; target_person_name: string; is_private: number }[];
      };
      expect(dossier.meetings).toHaveLength(2);
      expect(dossier.meetings.map(meeting => meeting.approved_budget_usd)).toEqual([15000, null]);
      expect(dossier.meetings[1]?.confirmed_pains_json).toBe('["manual scheduling blocks new jobs"]');
      expect(dossier.relationships).toHaveLength(1);
      expect(dossier.relationships[0]).toMatchObject({ path_status: 'met_directly', target_person_name: 'Dana Lake', is_private: 1 });
      expect(assessment().score_0_to_100).toBeGreaterThan(before.score_0_to_100);
      expect(assessment().coverage_0_to_1).toBeGreaterThan(before.coverage_0_to_1);
      expect(db.query('SELECT operator_notes FROM companies WHERE id=?').get(id)).toEqual({ operator_notes: 'My existing note' });
      expect(db.query('SELECT id FROM financial_events').all()).toEqual([]);
      const briefing = await (await app.request('/api/briefing/today')).json() as { followups: unknown[] };
      expect(briefing.followups[0]).toMatchObject({ company_id: id, next_action: 'Send a proposal', next_action_due_at: '2099-11-30' });
      expect(readFileSync(join(workspace, 'briefs', 'TODAY.md'), 'utf8')).toContain('2099-11-30 · **Example Works** · Send a proposal');
    } finally { db.close(); }
  });
  test('locked operator data survives inferred note entities and copilot resumes',async()=>{
    const {db,runner}=setup();
    upsertRecord(db,'companies',{name:'Example Works',website:'https://example.com',operator_notes:'Private confirmed notes',why_now_summary:'Operator assertion'},'operator');
    const output=research(); output.companies[0]!.operator_assertion='Example Works'; setOutput(output);
    const id=runner.trigger('noteCaptureEnrich',{text:'Met Example Works'}); await runner.wait(id);
    const row=db.query("SELECT operator_notes,why_now_summary FROM companies WHERE name='Example Works'").get() as {operator_notes:string,why_now_summary:string};
    expect(row.operator_notes).toBe('Private confirmed notes'); expect(row.why_now_summary).toBe('Operator assertion');
    setOutput({summary:'Answer ready',answer:'An answer with uncertainty.'});
    const targetId=(db.query("SELECT id FROM companies WHERE name='Example Works'").get() as {id:string}).id;
    const first=runner.trigger('copilot',{text:'What next?',thread_key:'test',subject_type:'company',subject_id:targetId}); await runner.wait(first);
    expect(readFileSync(process.env.FAKE_CLAUDE_PROMPT!,'utf8')).toContain('<focused_subject>');
    const second=runner.trigger('copilot',{text:'Challenge that',thread_key:'test'}); await runner.wait(second);
    expect(readFileSync(process.env.FAKE_CLAUDE_ARGS!,'utf8')).toContain('--resume\n11111111-1111-4111-8111-111111111111');
    expect((db.query("SELECT count(*) AS n FROM copilot_messages WHERE role='assistant'").get() as {n:number}).n).toBe(2);
    db.close();
  });
  test('research preserves distinct company and person identities and locks notes on the canonical company',async()=>{
    const {db,runner}=setup();
    try {
      upsertRecord(db,'companies',{id:'existing-domain',name:'Old public name',website:'https://example.com',city:'Metro',state:'XY'},'agent');
      const first=research(); first.companies[0]!.operator_assertion='Example Works';
      setOutput(first); const noteRun=runner.trigger('noteCaptureEnrich',{text:'Met Example Works'}); await runner.wait(noteRun);
      expect((db.query('SELECT status FROM agent_runs WHERE id=?').get(noteRun) as {status:string}).status).toBe('completed');
      expect(db.query('SELECT id,operator_notes FROM companies WHERE id=?').get('existing-domain')).toMatchObject({id:'existing-domain',operator_notes:'Example Works'});
      expect((db.query("SELECT count(*) AS n FROM companies WHERE normalized_domain='example.com'").get() as {n:number}).n).toBe(1);
      expect((db.query("SELECT count(*) AS n FROM companies WHERE name='Example Works'").get() as {n:number}).n).toBe(1);
      const alias=research(); alias.companies[0]!.name='Different Public Name';
      setOutput({...alias,people:[{operator_assertion:null,full_name:'Taylor Jones',role_title:'Director',role_category:'other',is_local_market:null,purchasing_authority:'unknown',company_name:'Different Public Name',public_profile_url:null,source_url:null}]});
      const aliasRun=runner.trigger('customMission',{}); await runner.wait(aliasRun);
      expect((db.query('SELECT status FROM agent_runs WHERE id=?').get(aliasRun) as {status:string}).status).toBe('completed');
      expect((db.query("SELECT company_id FROM people WHERE full_name='Taylor Jones'").get() as {company_id:string}).company_id).toBe('existing-domain');
      expect((db.query('SELECT name FROM companies WHERE id=?').get('existing-domain') as {name:string}).name).toBe('Example Works');
      const output=research();
      const company=output.companies[0]!;
      output.companies=[
        {...company,name:'Shared Name',website:'https://first.example',city:'North',state:'XY',operator_assertion:null},
        {...company,name:'Shared Name',website:'https://second.example',city:'South',state:'XY',operator_assertion:null},
        {...company,name:'Another Firm',website:'https://third.example',city:'South',state:'XY',operator_assertion:null},
      ];
      const people=[
        {operator_assertion:null,full_name:'Alex Smith',role_title:'Owner',role_category:'other',is_local_market:null,purchasing_authority:'unknown',company_name:'Shared Name',public_profile_url:null,source_url:null},
        {operator_assertion:null,full_name:'Alex Smith',role_title:'Director',role_category:'other',is_local_market:null,purchasing_authority:'unknown',company_name:'Another Firm',public_profile_url:null,source_url:null},
      ];
      setOutput({...output,people,claims:[{statement:'Ambiguous company fact',claim_type:'observed_fact',polarity:'supporting',source_url:'https://example.com/about',subject_type:'company',subject_name:'Shared Name'}]});
      const run=runner.trigger('localMarketHunt',{}); await runner.wait(run);
      expect((db.query('SELECT status FROM agent_runs WHERE id=?').get(run) as {status:string}).status).toBe('completed');
      expect((db.query("SELECT count(*) AS n FROM companies WHERE name='Shared Name'").get() as {n:number}).n).toBe(2);
      const found=db.query("SELECT company_id FROM people WHERE full_name='Alex Smith' ORDER BY role_title").all() as {company_id:string|null}[];
      expect(found).toHaveLength(2); expect(found.filter(row=>row.company_id===null)).toHaveLength(1);
      expect(found.find(row=>row.company_id!==null)?.company_id).toBe((db.query("SELECT id FROM companies WHERE name='Another Firm'").get() as {id:string}).id);
      expect((db.query("SELECT count(*) AS n FROM evidence_links e JOIN claims c ON c.id=e.claim_id WHERE c.statement='Ambiguous company fact'").get() as {n:number}).n).toBe(0);
    } finally {db.close();}
  });
  test('research links industry, buyer, people and events without losing geographic context',async()=>{
    const {db,runner}=setup();
    const industry=db.query('SELECT id,name FROM industries ORDER BY name LIMIT 1').get() as {id:string,name:string};
    const base=research();
    const company={...base.companies[0]!,industry_name:industry.name,buyer_segment_name:'Regional buyers',geographic_tier:2,estimated_drive_minutes:80,ownership_type:'private_independent',employee_band:'10-20',growth_signals:['Published hiring'],systems_or_ops_notes:'Scheduling expansion'};
    setOutput({...base,companies:[company],buyer_segments:[{industry_name:industry.name,name:'Regional buyers',procurement_friction:'moderate_ops_led',growth_stress_summary:null,recommended_initial_offer:null}],people:[{operator_assertion:null,full_name:'Local Buyer',role_title:'Owner',company_name:company.name,role_category:'owner_founder',is_local_market:true,purchasing_authority:'likely',public_profile_url:null,source_url:null}],networking_orgs:[{name:'Local association',website:null,city:null,state:null,org_type:'chamber',buyer_density_score:null,vendor_noise_level:'unknown'}],events:[{title:'Buyer meeting',start_at:'2099-01-01T12:00:00Z',org_name:'Local association',industry_name:industry.name,related_company_names:[company.name],geographic_tier:2,city:'Metro',state:'XY',source_url:'https://example.com/event',expected_buyer_roles:'Owners',prep_brief_md:'Prepare questions'}]});
    const id=runner.trigger('localMarketHunt',{}); await runner.wait(id);
    expect((db.query('SELECT status FROM agent_runs WHERE id=?').get(id) as {status:string}).status).toBe('completed');
    const stored=db.query('SELECT * FROM companies WHERE name=?').get(company.name) as Record<string,unknown>;
    expect(stored).toMatchObject({industry_id:industry.id,geographic_tier:2,estimated_drive_minutes:80,employee_band:'10-20'});
    expect(stored.buyer_segment_id).toBeTruthy(); expect(JSON.parse(String(stored.growth_signals_json))).toEqual(['Published hiring']);
    expect(db.query('SELECT role_category,is_local_market,purchasing_authority FROM people WHERE full_name=?').get('Local Buyer')).toMatchObject({role_category:'owner_founder',is_local_market:1,purchasing_authority:'likely'});
    const event=db.query('SELECT * FROM events WHERE title=?').get('Buyer meeting') as Record<string,unknown>;
    expect(event.org_id).toBeTruthy(); expect(event.industry_id).toBe(industry.id); expect(JSON.parse(String(event.related_company_ids_json))).toContain(stored.id); expect(event.geographic_tier).toBe(2); db.close();
  });
  test('export failure retains committed results and emits a terminal failure',async()=>{
    const {workspace,db,runner}=setup(); setOutput(research());
    mkdirSync(join(workspace,'briefs','TODAY.md'));
    const events:string[]=[]; runner.subscribe(event=>events.push(event.type));
    const id=runner.trigger('localMarketHunt',{}); await runner.wait(id);
    const row=db.query('SELECT status,error_message,records_written FROM agent_runs WHERE id=?').get(id) as {status:string,error_message:string,records_written:number};
    expect(row.status).toBe('failed'); expect(row.error_message).toContain('saved in the local database'); expect(row.records_written).toBeGreaterThan(0);
    expect(db.query("SELECT id FROM companies WHERE name='Example Works'").get()).toBeTruthy(); expect(events).toContain('failed'); db.close();
  });
  test('research assessments use unknown-aware coverage and authority caps',async()=>{
    const {db,runner}=setup();
    const output=research();
    output.companies[0]!.facility_role='branch_no_authority';
    const claims = [
      { ...output.claims[0]!, statement: 'The public directory lists the branch and a general number.', assessment_dimensions: ['decision_maker_access', 'relationship_or_event_path'] },
      { ...output.claims[0]!, statement: 'The branch could have money for the project.', claim_type: 'hypothesis', assessment_dimensions: ['buyer_capacity_and_urgency'] },
    ];
    const assessed = { ...output, claims, assessments:[{ subject_type:'company_handshake',subject_name:'Example Works',financial_health:null,funded_demand_backlog:null,value_chain_profit_pool:null,realized_growth:null,low_structural_risk:null,buyer_financial_health:null,urgent_funded_problems:null,decision_maker_access:5,economic_growth:null,operator_skill_advantage:null,local_geo_meeting_practicality:null,relationship_or_event_path:5,buyer_capacity_and_urgency:5,operator_credibility_fit:null,primary_reasons:[],counter_evidence:['Unverified authority'],what_to_verify_next:'Check authority' }] };
    setOutput(assessed);
    const id=runner.trigger('localMarketHunt',{}); await runner.wait(id);
    const score=db.query("SELECT score_0_to_100,coverage_0_to_1 FROM assessments WHERE subject_type='company_handshake'").get() as {score_0_to_100:number,coverage_0_to_1:number};
    expect(score.score_0_to_100).toBe(40); expect(score.coverage_0_to_1).toBe(.5);
    db.close();
  });
  test('Census requires a key and missing-key errors are actionable',async()=>{
    const original=globalThis.fetch, prior=process.env.CENSUS_API_KEY;
    try {
      process.env.CENSUS_API_KEY='test-key';
      const urls:string[]=[];
      globalThis.fetch=Object.assign(async (input: RequestInfo | URL) => { urls.push(String(input)); const u=new URL(String(input)); return new Response(JSON.stringify([['NAME','ESTAB','PAYANN','NAICS2017','LFO','EMPSZES'],['Example','12','D',u.searchParams.get('NAICS2017'),'001','001']])); }, {preconnect:original.preconnect});
      const result=await fetchCensusCbp('12345','62');
      expect(urls).toHaveLength(4); expect(urls.every(url=>new URL(url).searchParams.get('key')==='test-key')).toBe(true);
      expect(urls.every(url=>{ const u=new URL(url); return u.searchParams.has('NAICS2017') && !u.searchParams.has('NAICS2022') && u.searchParams.get('LFO')==='001' && u.searchParams.get('EMPSZES')==='001'; })).toBe(true);
      expect(urls.map(url=>new URL(url).searchParams.get('NAICS2017')).sort()).toEqual(['00','00','62','62']);
      expect(result.metro.establishments).toBe(12); expect(result.metro.annualPayrollThousands).toBeNull();
      globalThis.fetch=Object.assign(async()=>new Response(JSON.stringify([['NAME','ESTAB','PAYANN','NAICS2017','LFO','EMPSZES'],['wrong','90','90','62','002','001']])), {preconnect:original.preconnect});
      await expect(fetchCensusCbp('12345','62')).rejects.toThrow('dimensions did not match');
      await expect(fetchCensusCbp('12345','62',2017)).rejects.toThrow('Unsupported Census CBP vintage');
      await expect(fetchCensusCbp('12345','62',2024)).rejects.toThrow('Unsupported Census CBP vintage');
      delete process.env.CENSUS_API_KEY;
      globalThis.fetch=Object.assign(async()=>new Response('<html>Missing key</html>',{headers:{'x-datawebapi-keyerror':'1'}}), {preconnect:original.preconnect});
      await expect(fetchCensusCbp('12345','62')).rejects.toThrow('CENSUS_API_KEY');
    } finally { globalThis.fetch=original; if (prior===undefined) delete process.env.CENSUS_API_KEY; else process.env.CENSUS_API_KEY=prior; }
  });
  test('macro scan compares representative codes for the active CBSA and persists labeled public evidence',async()=>{
    const {db,runner}=setup(), original=globalThis.fetch, prior=process.env.CENSUS_API_KEY;
    try {
      db.exec('DELETE FROM industries');
      upsertRecord(db,'industries',{id:'i1',name:'First',slug:'first',naics_codes:['621111','621210']},'public_data');
      upsertRecord(db,'industries',{id:'i2',name:'Second',slug:'second',naics_codes:['621111']},'public_data');
      upsertRecord(db,'operator_profile',{id:'default',cbsa_code:'12345'},'operator');
      let calls=0;
      process.env.CENSUS_API_KEY='test-key';
      globalThis.fetch=Object.assign(async(input:RequestInfo | URL)=>{ calls++; const code=new URL(String(input)).searchParams.get('NAICS2017'); return new Response(JSON.stringify([['NAME','ESTAB','PAYANN','NAICS2017','LFO','EMPSZES'],['Area','10','20',code,'001','001']])); },{preconnect:original.preconnect});
      setOutput({ ...research(), industries: ['First', 'Second'].map(name => ({
        name, summary_thesis: null, counter_thesis: null, revenue_growth_realized_pct: null,
        employment_growth_forecast_pct: null, operating_margin_pct: null, backlog_months: null, source_url: null,
      })) });
      const run=runner.trigger('macroScan',{}); await runner.wait(run);
      const row=db.query('SELECT status,error_message FROM agent_runs WHERE id=?').get(run) as {status:string,error_message:string};
      expect(row.status).toBe('completed'); expect(calls).toBe(4);
      expect((db.query("SELECT count(*) AS n FROM claims WHERE created_by='public_data' AND statement LIKE '%representative NAICS 621111%'").get() as {n:number}).n).toBe(4);
      expect((db.query("SELECT count(*) AS n FROM evidence_links WHERE subject_type='industry'").get() as {n:number}).n).toBe(8);
      expect(readFileSync(process.env.FAKE_CLAUDE_PROMPT!,'utf8')).toContain('12345');
    } finally {
      globalThis.fetch=original;
      if (prior===undefined) delete process.env.CENSUS_API_KEY; else process.env.CENSUS_API_KEY=prior;
      db.close();
    }
  });
  test('macro scan keeps completed batches and reports missing Census credentials', async () => {
    const {db,runner}=setup(), prior=process.env.CENSUS_API_KEY;
    try {
      delete process.env.CENSUS_API_KEY;
      db.exec('DELETE FROM industries');
      upsertRecord(db, 'operator_profile', { id: 'default', cbsa_code: '12345' }, 'operator');
      const industries = Array.from({ length: 9 }, (_, index) => ({
        name: `Sector ${index}`, summary_thesis: 'Research saved', counter_thesis: null,
        revenue_growth_realized_pct: null, employment_growth_forecast_pct: null,
        operating_margin_pct: null, backlog_months: null, source_url: null,
      }));
      for (const item of industries) upsertRecord(db, 'industries', { name: item.name, slug: item.name, naics_codes: ['62'] }, 'public_data');
      setOutput({ ...research(), industries: industries.slice(0, 8) });
      const run = runner.trigger('macroScan', {});
      await runner.wait(run);
      const row = db.query('SELECT status, records_written, result_summary FROM agent_runs WHERE id=?').get(run);
      expect(row).toMatchObject({ status: 'failed', records_written: 8 });
      expect(row).toHaveProperty('result_summary', expect.stringContaining('Set CENSUS_API_KEY'));
      expect(db.query("SELECT count(*) AS n FROM industries WHERE summary_thesis='Research saved'").get()).toEqual({ n: 8 });
    } finally {
      if (prior===undefined) delete process.env.CENSUS_API_KEY; else process.env.CENSUS_API_KEY=prior;
      db.close();
    }
  });
  test('local Claude Code version is probed without a research run',async()=>{
    delete process.env.CLAUDE_BIN; process.env.SCOPE_AGENT_PROVIDER='claude';
    const health=await claudeHealth();
    expect(health.ok).toBe(true); expect(health.version).toContain('Claude Code'); expect(health.provider).toBe('claude');
  });
});

function setupCodex() {
  const workspace = mkdtempSync(join(tmpdir(), 'scope-codex-'));
  process.env.SCOPE_AGENT_PROVIDER = 'codex';
  process.env.CODEX_BIN = resolve('tests/fixtures/fake-codex.sh');
  process.env.CLAUDE_BIN = resolve('tests/fixtures/fake-claude.sh');
  delete process.env.CODEX_API_KEY;
  process.env.AGY_BIN = resolve('tests/fixtures/fake-agy.sh');
  process.env.FAKE_CODEX_OUTPUT = join(workspace, 'fixture.json');
  process.env.FAKE_CODEX_ARGS = join(workspace, 'args.txt');
  process.env.FAKE_CODEX_PROMPT = join(workspace, 'prompt.txt');
  return workspace;
}

describe('Codex CLI provider', () => {
  test('runs research with a strict output schema, live search and no session persistence', async () => {
    const workspace = setupCodex();
    const { db } = bootstrapWorkspace(workspace);
    try {
      const runner = createRunner(db, workspace);
      writeFileSync(process.env.FAKE_CODEX_OUTPUT!, JSON.stringify(research()));
      const events: unknown[] = [];
      runner.subscribe(event => events.push(event.type));
      const id = runner.trigger('customMission', { text: 'Research this market' });
      await runner.wait(id);
      expect(db.query('SELECT status, tokens_used FROM agent_runs WHERE id=?').get(id)).toEqual({ status: 'completed', tokens_used: 200 });
      expect(db.query("SELECT id FROM companies WHERE name='Example Works'").get()).toBeTruthy();
      expect(events).toContain('progress');

      const args = readFileSync(process.env.FAKE_CODEX_ARGS!, 'utf8').split('\n');
      expect(args.slice(0, 3)).toEqual(['exec', '-c', 'web_search="live"']);
      for (const flag of ['--json', '--output-schema', '-o', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral']) expect(args).toContain(flag);
      expect(args).not.toContain('resume');
      expect(args.filter(Boolean).at(-1)).toBe('-');
      const prompt = readFileSync(process.env.FAKE_CODEX_PROMPT!, 'utf8');
      for (const block of ['<operator_context>', '<geography_context>', '<adaptive_memory>']) expect(prompt).toContain(block);

      // Codex rejects a schema unless every object closes its properties and requires all of them.
      const open: string[] = [];
      const walk = (node: unknown, path: string) => {
        if (Array.isArray(node)) return node.forEach((item, index) => walk(item, `${path}[${index}]`));
        if (!node || typeof node !== 'object') return;
        const value = node as Record<string, unknown>;
        if (value.type === 'object' && value.properties) {
          const keys = Object.keys(value.properties as object);
          if (value.additionalProperties !== false || JSON.stringify(value.required) !== JSON.stringify(keys)) open.push(path);
        }
        for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
      };
      const schema = JSON.parse(readFileSync(join(workspace, 'runs', `${id}.schema.json`), 'utf8'));
      walk(schema, '$');
      expect(open).toEqual([]);
      expect(JSON.stringify(schema)).not.toContain('"default"');
      expect(toCodexJsonSchema({ type: 'object', properties: { a: { type: 'string', default: 'x' }, b: { type: 'object', properties: { c: { type: 'number' } } } }, required: ['a'] })).toEqual({
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'object', properties: { c: { type: 'number' } }, additionalProperties: false, required: ['c'] } },
        required: ['a', 'b'],
        additionalProperties: false,
      });
    } finally { db.close(); }
  });

  test('health reports the selected provider and both installations', async () => {
    setupCodex();
    const codex = await agentHealth();
    expect(codex).toMatchObject({ provider: 'codex', ok: true, hasAuth: true, binary: process.env.CODEX_BIN });
    expect(codex.version).toContain('Codex CLI');
    expect(codex.providers.claude.version).toContain('Claude Code');
    // With no explicit choice, a configured Claude binary wins.
    process.env.SCOPE_AGENT_PROVIDER = 'auto';
    expect((await agentHealth()).provider).toBe('claude');
    delete process.env.CLAUDE_BIN;
    expect((await agentHealth()).provider).toBe('codex');
    process.env.SCOPE_AGENT_PROVIDER = 'gemini';
    await expect(agentHealth()).rejects.toThrow('Unsupported SCOPE_AGENT_PROVIDER');
  });

  test('a thread that cannot be resumed starts a fresh run', async () => {
    const workspace = setupCodex();
    mkdirSync(join(workspace, 'runs'), { recursive: true });
    writeFileSync(process.env.FAKE_CODEX_OUTPUT!, JSON.stringify({ summary: 'Answer ready', answer: 'Recovered.' }));
    const request = { workspaceDir: workspace, runId: 'resume-run', prompt: 'Challenge that', schema: { type: 'object', properties: { summary: { type: 'string' }, answer: { type: 'string' } } } };
    const sessions: unknown[] = [];
    const resumed = await executeClaudeWithMeta({ ...request, resumeSessionId: 'thread-1', onEvent: event => { const e = event as { subtype?: string; session_id?: string }; if (e.subtype === 'init') sessions.push(e.session_id); } });
    expect(resumed).toEqual({ output: { summary: 'Answer ready', answer: 'Recovered.' }, tokensUsed: 200 });
    expect(sessions).toEqual(['22222222-2222-4222-8222-222222222222']);
    const resumeArgs = readFileSync(process.env.FAKE_CODEX_ARGS!, 'utf8').split('\n');
    expect(resumeArgs).toContain('resume'); expect(resumeArgs).toContain('thread-1'); expect(resumeArgs).not.toContain('--ephemeral');

    process.env.FAKE_CODEX_FAIL_ONCE_FILE = join(workspace, 'fail-once');
    writeFileSync(process.env.FAKE_CODEX_FAIL_ONCE_FILE, '1');
    const recovered = await executeClaudeWithMeta({ ...request, resumeSessionId: 'missing-thread' });
    expect(recovered.output).toEqual({ summary: 'Answer ready', answer: 'Recovered.' });
    const freshArgs = readFileSync(process.env.FAKE_CODEX_ARGS!, 'utf8').split('\n');
    expect(freshArgs).not.toContain('resume'); expect(freshArgs).toContain('--output-schema');
  });
});

function setupAntigravity() {
  const workspace = mkdtempSync(join(tmpdir(), 'scope-agy-'));
  process.env.SCOPE_AGENT_PROVIDER = 'antigravity';
  process.env.AGY_BIN = resolve('tests/fixtures/fake-agy.sh');
  process.env.CLAUDE_BIN = resolve('tests/fixtures/fake-claude.sh');
  delete process.env.CODEX_BIN;
  delete process.env.AGY_MODEL;
  for (const key of ['FAKE_AGY_SIGNED_OUT', 'FAKE_AGY_DENY_WEB', 'FAKE_AGY_QUOTA', 'FAKE_AGY_FAIL_ONCE_FILE']) delete process.env[key];
  process.env.FAKE_AGY_OUTPUT = join(workspace, 'fixture.json');
  process.env.FAKE_AGY_ARGS = join(workspace, 'args.txt');
  process.env.FAKE_AGY_PROMPT = join(workspace, 'prompt.txt');
  return workspace;
}

describe('Antigravity CLI provider', () => {
  test('runs research headlessly with an enforced schema, sandboxed, with shell and file writes denied for the run', async () => {
    const workspace = setupAntigravity();
    const { db } = bootstrapWorkspace(workspace);
    try {
      const runner = createRunner(db, workspace);
      writeFileSync(process.env.FAKE_AGY_OUTPUT!, JSON.stringify(research()));
      const events: unknown[] = [];
      runner.subscribe(event => events.push(event.type));
      const id = runner.trigger('customMission', { text: 'Research this market' });
      await runner.wait(id);
      expect(db.query('SELECT status, tokens_used, error_message FROM agent_runs WHERE id=?').get(id)).toEqual({ status: 'completed', tokens_used: 200, error_message: null });
      expect(db.query("SELECT id FROM companies WHERE name='Example Works'").get()).toBeTruthy();
      expect(events).toContain('progress');

      const args = readFileSync(process.env.FAKE_AGY_ARGS!, 'utf8').split('\n');
      expect(args.slice(0, 2)).toEqual(['--output-format', 'stream-json']);
      for (const flag of ['--json-schema', '--disable-slash-commands', '--sandbox', '--settings', '-p']) expect(args).toContain(flag);
      // Run-only permissions: web and workspace reads allowed, shell and writes denied, nothing saved to the user's settings.
      expect(JSON.parse(args[args.indexOf('--settings') + 1]!)).toEqual({ permissions: { allow: ['read_url(*)', 'read_file(*)'], deny: ['command(*)', 'write_file(*)'] } });
      for (const flag of ['--dangerously-skip-permissions', '--conversation', '--model', '--mode']) expect(args).not.toContain(flag);
      const schemaPath = args[args.indexOf('--json-schema') + 1]!;
      expect(schemaPath).toBe(join(workspace, 'runs', `${id}.schema.json`));
      expect(JSON.stringify(JSON.parse(readFileSync(schemaPath, 'utf8')))).not.toContain('"default"');
      const prompt = readFileSync(process.env.FAKE_AGY_PROMPT!, 'utf8');
      for (const block of ['Shell commands and file writes are disabled', '<operator_context>', '<geography_context>', '<adaptive_memory>', 'Research this market']) expect(prompt).toContain(block);
      expect(JSON.parse(readFileSync(join(workspace, 'runs', `${id}.output.json`), 'utf8')).summary).toBe('Found a cited lead');
    } finally { db.close(); }
  });

  test('health confirms sign-in by listing models, and auto mode finds Antigravity when it is the only runner', async () => {
    setupAntigravity();
    const health = await agentHealth();
    expect(health).toMatchObject({ provider: 'antigravity', ok: true, hasAuth: true, binary: process.env.AGY_BIN });
    expect(health.version).toBe('1.5.24');
    expect(health.providers.claude.version).toContain('Claude Code');
    process.env.FAKE_AGY_SIGNED_OUT = '1';
    expect(await agentHealth()).toMatchObject({ provider: 'antigravity', ok: true, hasAuth: false });
    delete process.env.FAKE_AGY_SIGNED_OUT;
    // With no explicit choice, a configured Claude binary still wins; without one, Antigravity is found.
    process.env.SCOPE_AGENT_PROVIDER = 'auto';
    expect((await agentHealth()).provider).toBe('claude');
    delete process.env.CLAUDE_BIN;
    expect((await agentHealth()).provider).toBe('antigravity');
    process.env.SCOPE_AGENT_PROVIDER = 'agy';
    expect((await agentHealth()).provider).toBe('antigravity');
  });

  test('resumes a conversation, starts fresh when it cannot, and reports blocked web access, usage limits and sign-out', async () => {
    const workspace = setupAntigravity();
    mkdirSync(join(workspace, 'runs'), { recursive: true });
    const answer = { summary: 'Answer ready', answer: 'Recovered.' };
    writeFileSync(process.env.FAKE_AGY_OUTPUT!, JSON.stringify(answer));
    const request = { workspaceDir: workspace, runId: 'agy-run', prompt: 'Challenge that', schema: { type: 'object', properties: { summary: { type: 'string' }, answer: { type: 'string' } } } };
    const sessions: unknown[] = [];
    const tools: unknown[] = [];
    const resumed = await executeClaudeWithMeta({ ...request, resumeSessionId: 'conversation-1', onEvent: event => {
      const e = event as { type?: string; subtype?: string; session_id?: string; message?: { content?: { name?: string }[] } };
      if (e.subtype === 'init') sessions.push(e.session_id);
      if (e.type === 'assistant') tools.push(...(e.message?.content ?? []).map(block => block.name));
    } });
    expect(resumed).toEqual({ output: answer, tokensUsed: 200 });
    expect(sessions).toEqual(['33333333-3333-4333-8333-333333333333']);
    // Each step arrives as ACTIVE then DONE or ERROR and is reported once, under names the progress feed understands.
    // The refused curl command does not fail the run: only blocked web tools do.
    expect(tools).toEqual(['WebSearch', 'Read']);
    const resumeArgs = readFileSync(process.env.FAKE_AGY_ARGS!, 'utf8').split('\n');
    expect(resumeArgs[resumeArgs.indexOf('--conversation') + 1]).toBe('conversation-1');

    process.env.FAKE_AGY_FAIL_ONCE_FILE = join(workspace, 'fail-once');
    writeFileSync(process.env.FAKE_AGY_FAIL_ONCE_FILE, '1');
    const recovered = await executeClaudeWithMeta({ ...request, resumeSessionId: 'missing-conversation' });
    expect(recovered.output).toEqual(answer);
    expect(readFileSync(process.env.FAKE_AGY_ARGS!, 'utf8').split('\n')).not.toContain('--conversation');

    // A prompt too long for an argument is handed over as a workspace file.
    const longPrompt = `${'Background detail. '.repeat(8000)}Final instruction.`;
    await executeClaudeWithMeta({ ...request, runId: 'agy-long', prompt: longPrompt });
    expect(readFileSync(join(workspace, 'runs', 'agy-long.prompt.md'), 'utf8').endsWith(longPrompt)).toBe(true);
    expect(readFileSync(process.env.FAKE_AGY_PROMPT!, 'utf8')).toContain('runs/agy-long.prompt.md');

    process.env.FAKE_AGY_DENY_WEB = '1';
    await expect(executeClaudeWithMeta(request)).rejects.toThrow('blocked web access for this run (search_web)');
    delete process.env.FAKE_AGY_DENY_WEB;
    process.env.FAKE_AGY_QUOTA = '1';
    await expect(executeClaudeWithMeta(request)).rejects.toThrow('Antigravity usage limit reached: Individual quota reached.');
    delete process.env.FAKE_AGY_QUOTA;
    process.env.FAKE_AGY_SIGNED_OUT = '1';
    await expect(executeClaudeWithMeta(request)).rejects.toThrow('Antigravity is not signed in');

    // Search citations arrive as temporary redirect links; each becomes the page it points to, and one that cannot be followed is kept.
    const link = (id: string) => `https://vertexaisearch.cloud.google.com/grounding-api-redirect/${id}`;
    const followed: string[] = [];
    const swapped = await resolveSearchRedirects(
      { sources: [{ url: link('a'), title: 'About' }, { url: link('b'), title: 'Gone' }, { url: 'https://example.com/direct', title: 'Direct' }], claims: [{ source_url: link('a'), statement: 'See ' + link('a') }] },
      async url => { followed.push(url); return url.endsWith('/a') ? 'https://example.com/about' : null; },
    );
    expect(swapped).toEqual({ sources: [{ url: 'https://example.com/about', title: 'About' }, { url: link('b'), title: 'Gone' }, { url: 'https://example.com/direct', title: 'Direct' }], claims: [{ source_url: 'https://example.com/about', statement: 'See ' + link('a') }] });
    expect(followed.sort()).toEqual([link('a'), link('b')]);
  });
});

describe('Geographic scope beyond local tiers', () => {
  const industryRow = { id: 'scope-industry', name: 'Scoped Sector', slug: 'scoped-sector', research_depth: 'deep_dived' };
  const scopedHunt = (state: string, city: string) => {
    const base = research();
    return { ...base, companies: [{ ...base.companies[0]!, industry_name: industryRow.name, city, state, geographic_tier: 4 }] };
  };
  function scopedRunner(profile: Record<string, unknown>) {
    const { workspace, db, runner } = setup();
    upsertRecord(db, 'operator_profile', { id: 'default', is_initialized: 1, name: 'Operator', ...profile }, 'operator');
    upsertRecord(db, 'industries', industryRow, 'public_data');
    upsertRecord(db, 'value_chain_nodes', { id: 'scope-node', industry_id: industryRow.id, role_name: 'Supplier' }, 'public_data');
    const hunt = async (state: string, city: string) => {
      setOutput(scopedHunt(state, city));
      const id = runner.trigger('localMarketHunt', { industry_id: industryRow.id });
      await runner.wait(id);
      return db.query('SELECT status, error_message FROM agent_runs WHERE id=?').get(id) as { status: string; error_message: string | null };
    };
    return { workspace, db, hunt };
  }

  test('a state-by-state hunt keeps out-of-drive-range companies in the chosen states and rejects others', async () => {
    const { db, hunt } = scopedRunner({ geography_mode: 'states', target_states: ['NC', 'SC'] });
    try {
      const outside = await hunt('TX', 'Austin');
      expect(outside.status).toBe('failed'); expect(outside.error_message).toContain('outside the selected target states (NC, SC)');
      expect(db.query("SELECT id FROM companies WHERE name='Example Works'").get()).toBeNull();
      expect((await hunt('NC', 'Raleigh')).status).toBe('completed');
      expect(db.query("SELECT state, geographic_tier, industry_id FROM companies WHERE name='Example Works'").get()).toEqual({ state: 'NC', geographic_tier: 4, industry_id: industryRow.id });
      const prompt = readFileSync(process.env.FAKE_CLAUDE_PROMPT!, 'utf8');
      expect(prompt).toContain('"geography_mode": "states"'); expect(prompt).toContain('target_states_json');
    } finally { db.close(); }
  });

  test('a city hunt accepts the metro around a target city and a nationwide hunt accepts any state', async () => {
    const cities = scopedRunner({ geography_mode: 'cities', target_cities: ['Raleigh, NC', 'Atlanta, GA'] });
    try {
      expect((await cities.hunt('TX', 'Austin')).status).toBe('failed');
      expect((await cities.hunt('NC', 'Cary')).status).toBe('completed');
    } finally { cities.db.close(); }
    const national = scopedRunner({ geography_mode: 'us_national' });
    try { expect((await national.hunt('TX', 'Austin')).status).toBe('completed'); } finally { national.db.close(); }
    const local = scopedRunner({});
    try { expect((await local.hunt('TX', 'Austin')).status).toBe('failed'); } finally { local.db.close(); }
  });

  test('Census compares chosen states or the nation without a metro code', async () => {
    const original = globalThis.fetch, prior = process.env.CENSUS_API_KEY;
    try {
      process.env.CENSUS_API_KEY = 'test-key';
      const requested: string[] = [];
      globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
        const u = new URL(String(input)); const area = u.searchParams.get('for')!; requested.push(`${area}|${u.searchParams.get('NAICS2017')}`);
        const total = u.searchParams.get('NAICS2017') === '00';
        const count = area.startsWith('us') ? (total ? '1000' : '100') : (total ? '100' : '20');
        return new Response(JSON.stringify([['NAME', 'ESTAB', 'PAYANN', 'NAICS2017', 'LFO', 'EMPSZES'], ['Area', count, '5', u.searchParams.get('NAICS2017'), '001', '001']]));
      }, { preconnect: original.preconnect });
      const states = await fetchCensusCbpForScope({ mode: 'states', states: ['nc', 'SC', 'ZZ'] }, '62');
      expect(requested.sort()).toEqual(['state:37|00', 'state:37|62', 'state:45|00', 'state:45|62', 'us:*|00', 'us:*|62']);
      expect(states).toMatchObject({ geographyLabel: 'States NC, SC', cbsa: 'NC,SC', metro: { establishments: 40, annualPayrollThousands: 10 }, national: { establishments: 100 } });
      expect(states.locationQuotient).toBeCloseTo(2, 10);
      requested.length = 0;
      const nation = await fetchCensusCbpForScope({ mode: 'us_national' }, '62');
      expect(requested).toEqual(['us:*|62']);
      expect(nation).toMatchObject({ geographyLabel: 'US', cbsa: 'US', locationQuotient: null, metro: { establishments: null }, national: { establishments: 100 } });
      await expect(fetchCensusCbpForScope({ mode: 'states', states: [] }, '62')).rejects.toThrow('at least one valid US state code');
    } finally { globalThis.fetch = original; if (prior === undefined) delete process.env.CENSUS_API_KEY; else process.env.CENSUS_API_KEY = prior; }
  });
});

describe('Coding-agent CLI and MCP bridge', () => {
  const pack = {
    profile: { name: 'Sample Startup', headline: 'B2B workflow software', geography_mode: 'states', target_states: ['nc', 'sc'], target_buyer_employee_min: 20, target_buyer_employee_max: 500, allow_cold_outreach: true, min_engagement_usd: 10000, target_engagement_usd: 40000 },
    capabilities: [{ name: 'Workflow automation', category: 'engineering', kind: 'delivery', proficiency: 5 }],
    offerings: [{ name: 'Pilot deployment', offering_type: 'custom_implementation', typical_price_min_usd: 10000, typical_price_max_usd: 40000 }],
    industries: [{ name: 'Specialty Logistics', naics_codes: ['488510'] }],
    operator_thesis_md: 'Sell to operators with funded backlog.',
  };
  const cli = async (workspace: string, argv: string[], stdinText?: string) => {
    const result = await runScopeCli([...argv, '--json'], { workspaceDir: workspace, stdinText });
    return { ...result, json: JSON.parse(result.stdout) };
  };

  test('the CLI applies an interview pack, reports funnel status and adds industries', async () => {
    setup();
    const workspace = mkdtempSync(join(tmpdir(), 'scope-cli-'));
    const before = await cli(workspace, ['status']);
    expect(before.json).toMatchObject({ initialized: false, geography_mode: 'local_tiers', server: { reachable: false } });
    expect(before.json.recommended_next_step).toContain('apply-pack');

    const applied = await cli(workspace, ['apply-pack'], JSON.stringify(pack));
    expect(applied.exitCode).toBe(0);
    expect(applied.json).toMatchObject({ ok: true, initialized: true, profile: { name: 'Sample Startup', geography_mode: 'states', target_states: ['NC', 'SC'], allow_cold_outreach: true }, counts: { capabilities: 1, offerings: 1, industries: 26 } });
    const savedProfile = JSON.parse(readFileSync(join(workspace, 'pack', 'profile.json'), 'utf8'));
    expect(savedProfile).toMatchObject({ name: 'Sample Startup', geography_mode: 'states', target_states: ['NC', 'SC'], target_buyer_employee_min: 20, allow_cold_outreach: true });
    expect(readFileSync(join(workspace, 'pack', 'operator_thesis.md'), 'utf8')).toContain('funded backlog');
    // Named industries join the starter universe instead of replacing it, in the pack as in the database.
    const packIndustries = JSON.parse(readFileSync(join(workspace, 'pack', 'industries.json'), 'utf8')) as { slug: string }[];
    expect(packIndustries).toHaveLength(26); expect(packIndustries.at(-1)).toMatchObject({ name: 'Specialty Logistics', slug: 'specialty-logistics' });
    expect(readFileSync(join(workspace, '.gitignore'), 'utf8')).toContain('db/');

    const status = await cli(workspace, ['status']);
    expect(status.json).toMatchObject({ initialized: true, operator_name: 'Sample Startup', geography: { mode: 'states', target_states: ['NC', 'SC'], allow_cold_outreach: true }, agent: { provider: 'claude', ok: true }, counts: { industries: { total: 26, scanned: 0 } } });
    expect(status.json.recommended_next_step).toContain('scope scan');

    // Re-applying the same pack is idempotent, and a restart reads the same pack without conflict.
    expect((await cli(workspace, ['apply-pack'], JSON.stringify(pack))).json.counts).toEqual(applied.json.counts);
    const { db } = bootstrapWorkspace(workspace);
    expect(db.query("SELECT geography_mode, target_states_json, is_initialized FROM operator_profile WHERE id='default'").get()).toEqual({ geography_mode: 'states', target_states_json: '["NC","SC"]', is_initialized: 1 });
    db.close();

    const added = await cli(workspace, ['add-industry', '--name', 'Dental Groups', '--naics', '621210']);
    expect(added.json).toMatchObject({ name: 'Dental Groups', slug: 'dental-groups', category_type: 'naics_sector' });
    const listed = await cli(workspace, ['industries', '--filter', 'unscanned']);
    const names = listed.json.map((item: { name: string }) => item.name);
    expect(names).toHaveLength(27); expect(names).toContain('Dental Groups'); expect(names).toContain('Specialty Logistics');
    expect(listed.json[0].research).toMatchObject({ scanned: false, deepDive: false, localOpportunities: 0 });
    const text = await runScopeCli(['industries'], { workspaceDir: workspace });
    expect(text.stdout).toContain('Dental Groups'); expect(text.stdout).toContain('S1:pending');

    const invalid = await cli(workspace, ['apply-pack'], JSON.stringify({ profile: { name: 'X', geography_mode: 'planet' } }));
    expect(invalid.exitCode).toBe(1); expect(invalid.json.error).toBeTruthy();
    expect((await runScopeCli(['nonsense'], { workspaceDir: workspace })).exitCode).toBe(1);
    expect((await runScopeCli(['--help'])).stdout).toContain('apply-pack');
  });

  test('the CLI runs a research step in-process when no server is running', async () => {
    const { workspace, db } = setup();
    db.close();
    setOutput(research());
    const run = await cli(workspace, ['mission', 'Find', 'cited', 'leads']);
    expect(run.exitCode).toBe(0);
    expect(run.json).toMatchObject({ playbook: 'customMission', status: 'completed', via: 'in_process' });
    expect(readFileSync(process.env.FAKE_CLAUDE_PROMPT!, 'utf8')).toContain('Find cited leads');
    const pursuits = await cli(workspace, ['pursuits']);
    expect(pursuits.json.map((item: { name: string }) => item.name)).toContain('Example Works');
    const dossier = await cli(workspace, ['dossier', 'example.com']);
    expect(dossier.json.company.name).toBe('Example Works'); expect(dossier.json.claims.length).toBeGreaterThan(0);
    expect((await cli(workspace, ['runs'])).json[0]).toMatchObject({ playbook: 'customMission', status: 'completed' });
    expect((await runScopeCli(['briefing'], { workspaceDir: workspace })).stdout.length).toBeGreaterThan(0);
    expect((await cli(workspace, ['deep-dive', 'No Such Industry'])).exitCode).toBe(1);
  });

  test('the MCP server lists its tools and serves the same operations over JSON-RPC', async () => {
    setup();
    const workspace = mkdtempSync(join(tmpdir(), 'scope-mcp-'));
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const response = await handleMcpRequest({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }, { workspaceDir: workspace });
      const result = response!.result as { content: { type: string; text: string }[]; isError?: boolean };
      return { isError: Boolean(result.isError), data: JSON.parse(result.content[0]!.text) };
    };
    expect(await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).toMatchObject({ id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'opportunity-scope' } } });
    expect(await handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    const listed = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect((listed!.result as { tools: { name: string }[] }).tools.map(tool => tool.name)).toEqual(['scope_status', 'scope_configure_pack', 'scope_list_industries', 'scope_add_industry', 'scope_trigger_run', 'scope_get_runs', 'scope_list_pursuits', 'scope_get_dossier', 'scope_today_briefing']);
    expect(MCP_TOOLS.every(tool => tool.inputSchema.type === 'object' && tool.description.length > 0)).toBe(true);
    expect(await handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'resources/list' })).toMatchObject({ id: 3, error: { code: -32601 } });

    expect((await call('scope_configure_pack', pack)).data).toMatchObject({ ok: true, initialized: true, profile: { geography_mode: 'states', target_states: ['NC', 'SC'] } });
    expect((await call('scope_status')).data).toMatchObject({ initialized: true, operator_name: 'Sample Startup', geography_mode: 'states' });
    expect((await call('scope_add_industry', { name: 'Dental Groups', naics_codes: ['621210'] })).data).toMatchObject({ slug: 'dental-groups' });
    expect((await call('scope_list_industries')).data).toHaveLength(27);
    expect((await call('scope_list_pursuits')).data).toEqual([]);
    expect((await call('scope_today_briefing')).data.markdown).toEqual(expect.any(String));
    const missing = await call('scope_get_dossier', { target: 'Nobody Inc' });
    expect(missing.isError).toBe(true); expect(missing.data.error).toContain('Pursuit not found');
    const blocked = await call('scope_trigger_run', { playbook: 'onboardingBootstrap' });
    expect(blocked.isError).toBe(true); expect(blocked.data.error).toContain('Invalid playbook');
    expect((await call('scope_unknown')).isError).toBe(true);
  });
});
