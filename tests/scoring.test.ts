import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/client';
import { upsertRecord } from '../src/db/upsert';
import {
  cashLedger,
  companyMarketAssessmentsSql,
  companyRankSql,
  defaultWeights,
  nonLocalHandshakeWeights,
  recomputeAssessments,
  scoreDimensions,
  scoreHandshake,
} from '../src/shared/scoring';
describe('economic scoring',()=>{
  test('weights, unknowns and coverage retain their meaning',()=>{
    expect(scoreDimensions({a:5,b:3,c:null},{a:.3,b:.2,c:.5})).toEqual({score:84,coverage:.5,missing_dimensions:['c'],effective_rank_score:63});
    expect(scoreDimensions({a:null,b:null},{a:.5,b:.5}).score).toBeNull();
    expect(scoreDimensions({a:5,b:1},{a:.8,b:.2}).score).toBe(84);
    expect(scoreDimensions({a:5,b:1},{a:.2,b:.8}).score).toBe(36);
  });
  test('branch and directory-only scores are capped without inventing missing evidence',()=>{
    const result=scoreHandshake({decision_maker_access:5,relationship_or_event_path:5,local_geo_meeting_practicality:null,buyer_capacity_and_urgency:null,operator_credibility_fit:null},undefined,{facility_role:'branch_no_authority'});
    expect(result.dimensions.decision_maker_access).toBe(2); expect(result.dimensions.relationship_or_event_path).toBe(2); expect(result.coverage).toBe(.5); expect(result.score).toBe(40);
    const ratings = { decision_maker_access: 5, buyer_capacity_and_urgency: 4 };
    const friction = { procurement_friction: 'high_enterprise_rfp', outside_target_size: true };
    expect(scoreHandshake(ratings, undefined, friction).dimensions).toEqual({ decision_maker_access: 2, buyer_capacity_and_urgency: 2 });
    expect(scoreHandshake({}, undefined, { ...friction, has_met_person: true, has_approved_budget: true }).dimensions).toEqual({
      decision_maker_access: 4, relationship_or_event_path: 4, buyer_capacity_and_urgency: 5,
    });
  });
  test('proposals and invoices do not become cash or change the budget',()=>{
    expect(cashLedger([{event_type:'proposal_sent',amount_usd:10000},{event_type:'invoice_sent',amount_usd:8000},{event_type:'cash_collected',amount_usd:2000},{event_type:'delivery_expense',amount_usd:500},{event_type:'bd_travel_expense',amount_usd:100}],750)).toEqual({cash_collected_usd:2000,delivery_expense_usd:500,bd_travel_expense_usd:100,spendable_bd_budget_usd:750,net_collected_contribution_usd:1400});
  });
});

test('recalculation requires fresh linked evidence, applies changed weights and preserves manual overrides',()=>{
  const db=openDatabase(':memory:');
  upsertRecord(db,'operator_profile',{id:'default',scoring_weights:{industry_macro:{financial_health:.6,funded_demand_backlog:.1,value_chain_profit_pool:.1,realized_growth:.1,low_structural_risk:.1}}},'operator');
  upsertRecord(db,'industries',{id:'sector',slug:'sector',name:'Sector'},'operator');
  upsertRecord(db, 'sources', { id: 'current', url: 'https://example.test/industry', excerpt_path: 'excerpts/current.txt', retrieved_at: new Date().toISOString() });
  upsertRecord(db, 'sources', { id: 'old', url: 'https://example.test/archive', excerpt_path: 'excerpts/old.txt', retrieved_at: '2000-01-01T00:00:00Z' });
  for (const [id, sourceId, claimType, metricName, dimension] of [
    ['margin', 'current', 'observed_fact', 'operating_margin_pct', null],
    ['backlog', 'current', 'company_disclosure', 'backlog_months', null],
    ['risk', 'old', 'observed_fact', null, 'low_structural_risk'],
    ['forecast', 'current', 'forecast', 'revenue_growth_realized_pct', 'realized_growth'],
  ] as const) {
    upsertRecord(db, 'claims', { id, source_id: sourceId, claim_type: claimType, status: 'current', metric_name: metricName, metric_value: 3 });
    upsertRecord(db, 'evidence_links', { id: `e-${id}`, claim_id: id, subject_type: 'industry', subject_id: 'sector',
      assessment_dimensions: dimension ? [dimension] : [] });
  }

  upsertRecord(db,'assessments',{id:'auto',subject_type:'industry',subject_id:'sector',dimensions:{financial_health:5,funded_demand_backlog:1,value_chain_profit_pool:1,realized_growth:1,low_structural_risk:1}},'operator');
  upsertRecord(db,'assessments',{id:'manual',subject_type:'industry',subject_id:'sector',dimensions:{financial_health:1},score_0_to_100:91,coverage_0_to_1:1,is_manual_override:1},'operator');
  recomputeAssessments(db);
  expect(db.query('SELECT score_0_to_100, coverage_0_to_1 FROM assessments WHERE id=?').get('auto')).toEqual({ score_0_to_100: 88.6, coverage_0_to_1: 0.7 });
  expect(recomputeAssessments(db)).toBe(false);
  expect((db.query('SELECT score_0_to_100 FROM assessments WHERE id=?').get('manual') as {score_0_to_100:number}).score_0_to_100).toBe(91);
  upsertRecord(db,'operator_profile',{id:'default',scoring_weights:{industry_macro:{financial_health:.2,funded_demand_backlog:.2,value_chain_profit_pool:.2,realized_growth:.2,low_structural_risk:.2}}},'operator');
  recomputeAssessments(db);
  expect(db.query('SELECT score_0_to_100, coverage_0_to_1 FROM assessments WHERE id=?').get('auto')).toEqual({ score_0_to_100: 60, coverage_0_to_1: 0.4 });
  db.close();
});

test('market evidence changes pursuit priority without changing the displayed handshake score', () => {
  const db = openDatabase(':memory:');
  for (const [id, industryScore, handshakeScore] of [['weak', 30, 75], ['strong', 90, 70]] as const) {
    upsertRecord(db, 'industries', { id, name: id, slug: id });
    upsertRecord(db, 'companies', { id, name: id, industry_id: id });
    upsertRecord(db, 'assessments', { id: `industry-${id}`, subject_type: 'industry', subject_id: id, score_0_to_100: industryScore, coverage_0_to_1: 1 });
    upsertRecord(db, 'assessments', { id: `company-${id}`, subject_type: 'company_handshake', subject_id: id, score_0_to_100: handshakeScore, coverage_0_to_1: 1 });
  }
  expect(db.query(`
    SELECT c.id, a.score_0_to_100 FROM companies c
    JOIN assessments a ON a.subject_type='company_handshake' AND a.subject_id=c.id
    ${companyMarketAssessmentsSql} ORDER BY ${companyRankSql} DESC
  `).all()).toEqual([{ id: 'strong', score_0_to_100: 70 }, { id: 'weak', score_0_to_100: 75 }]);
  db.close();
});

test("a publicly named executive does not lift the cold-route cap; the operator's own contact does", () => {
  const db = openDatabase(':memory:');
  const now = new Date().toISOString();
  upsertRecord(db, 'companies', { id: 'firm', name: 'Firm' });
  upsertRecord(db, 'sources', { id: 'site', url: 'https://example.test/leadership', excerpt_path: 'excerpts/site.txt', retrieved_at: now });
  upsertRecord(db, 'claims', { id: 'route', source_id: 'site', claim_type: 'company_disclosure', status: 'current' });
  upsertRecord(db, 'evidence_links', { id: 'e-route', claim_id: 'route', subject_type: 'company', subject_id: 'firm', assessment_dimensions: ['relationship_or_event_path'] });
  upsertRecord(db, 'assessments', { id: 'handshake', subject_type: 'company_handshake', subject_id: 'firm', dimensions: { relationship_or_event_path: 5 } }, 'operator');
  upsertRecord(db, 'people', { id: 'lead', company_id: 'firm', full_name: 'Pat Lead', role_title: 'President', verified_at: now });
  const counted = () => {
    recomputeAssessments(db);
    const row = db.query("SELECT effective_dimensions_json AS json FROM assessments WHERE id='handshake'").get() as { json: string };
    return JSON.parse(row.json).relationship_or_event_path;
  };
  expect(counted()).toBe(2);
  upsertRecord(db, 'people', { id: 'lead', is_private_contact: 1 }, 'operator');
  expect(counted()).toBe(5);
  db.close();
});

test('enforces target_buyer_employee_min and target_buyer_employee_max band when revenue is unknown', () => {
  const db = openDatabase(':memory:');
  const now = new Date().toISOString();
  upsertRecord(
    db,
    'operator_profile',
    { id: 'default', target_buyer_employee_min: 20, target_buyer_employee_max: 250 },
    'operator',
  );
  upsertRecord(db, 'sources', {
    id: 'src',
    url: 'https://example.test/team',
    excerpt_path: 'excerpts/team.txt',
    retrieved_at: now,
  });

  for (const [id, headcount] of [['small', 8], ['fit', 75], ['large', 900]] as const) {
    upsertRecord(db, 'companies', { id, name: id });
    upsertRecord(db, 'claims', {
      id: `emp-${id}`,
      source_id: 'src',
      claim_type: 'company_disclosure',
      status: 'current',
      metric_name: 'employee_count',
      metric_value: headcount,
    });
    upsertRecord(db, 'evidence_links', {
      id: `ev-${id}`,
      claim_id: `emp-${id}`,
      subject_type: 'company',
      subject_id: id,
      assessment_dimensions: ['buyer_capacity_and_urgency'],
    });
    upsertRecord(
      db,
      'assessments',
      {
        id: `a-${id}`,
        subject_type: 'company_handshake',
        subject_id: id,
        dimensions: { buyer_capacity_and_urgency: 5 },
      },
      'operator',
    );
  }

  recomputeAssessments(db);
  const readScore = (id: string) =>
    db.query('SELECT score_0_to_100, effective_dimensions_json FROM assessments WHERE id=?').get(`a-${id}`) as {
      score_0_to_100: number;
      effective_dimensions_json: string;
    };

  expect(JSON.parse(readScore('small').effective_dimensions_json).buyer_capacity_and_urgency).toBe(2);
  expect(readScore('small').score_0_to_100).toBe(40);
  expect(JSON.parse(readScore('fit').effective_dimensions_json).buyer_capacity_and_urgency).toBe(5);
  expect(readScore('fit').score_0_to_100).toBe(100);
  expect(JSON.parse(readScore('large').effective_dimensions_json).buyer_capacity_and_urgency).toBe(2);
  expect(readScore('large').score_0_to_100).toBe(40);
  db.close();
});

test('non-local geography_mode uses nonLocalHandshakeWeights unless custom company_handshake weights are configured', () => {
  expect(Object.keys(nonLocalHandshakeWeights).sort()).toEqual(Object.keys(defaultWeights.company_handshake).sort());
  expect(Object.values(nonLocalHandshakeWeights).reduce((sum, w) => sum + w, 0)).toBeCloseTo(1, 10);

  const db = openDatabase(':memory:');
  const now = new Date().toISOString();
  upsertRecord(db, 'operator_profile', { id: 'default', geography_mode: 'local_tiers' }, 'operator');
  upsertRecord(db, 'companies', { id: 'firm', name: 'Firm' });
  upsertRecord(db, 'people', { id: 'contact', company_id: 'firm', full_name: 'Alex Exec', role_title: 'CTO', is_private_contact: 1 }, 'operator');
  upsertRecord(db, 'sources', { id: 'src', url: 'https://example.test/firm', excerpt_path: 'excerpts/firm.txt', retrieved_at: now });
  upsertRecord(db, 'claims', { id: 'c1', source_id: 'src', claim_type: 'company_disclosure', status: 'current' });
  upsertRecord(db, 'evidence_links', {
    id: 'e1',
    claim_id: 'c1',
    subject_type: 'company',
    subject_id: 'firm',
    assessment_dimensions: [
      'decision_maker_access',
      'local_geo_meeting_practicality',
      'relationship_or_event_path',
      'buyer_capacity_and_urgency',
      'operator_credibility_fit',
    ],
  });
  upsertRecord(
    db,
    'assessments',
    {
      id: 'handshake',
      subject_type: 'company_handshake',
      subject_id: 'firm',
      dimensions: {
        decision_maker_access: 5,
        local_geo_meeting_practicality: 1,
        relationship_or_event_path: 4,
        buyer_capacity_and_urgency: 5,
        operator_credibility_fit: 5,
      },
    },
    'operator',
  );

  const currentScore = () => {
    recomputeAssessments(db);
    return (db.query("SELECT score_0_to_100 FROM assessments WHERE id='handshake'").get() as { score_0_to_100: number }).score_0_to_100;
  };

  expect(currentScore()).toBe(80);
  upsertRecord(db, 'operator_profile', { id: 'default', geography_mode: 'states' }, 'operator');
  expect(currentScore()).toBe(93);
  upsertRecord(db, 'operator_profile', { id: 'default', geography_mode: 'us_national' }, 'operator');
  expect(currentScore()).toBe(93);

  upsertRecord(
    db,
    'operator_profile',
    {
      id: 'default',
      geography_mode: 'us_national',
      scoring_weights: {
        company_handshake: {
          decision_maker_access: 0.1,
          local_geo_meeting_practicality: 0.6,
          relationship_or_event_path: 0.1,
          buyer_capacity_and_urgency: 0.1,
          operator_credibility_fit: 0.1,
        },
      },
    },
    'operator',
  );
  expect(currentScore()).toBe(50);
  db.close();
});
