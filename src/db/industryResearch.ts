import type { IndustryResearch } from '../shared/types';
import type { Row } from './upsert';

export const industryResearchColumns = `
  (SELECT count(*) FROM value_chain_nodes WHERE industry_id=i.id) AS value_chain_nodes_count,
  (SELECT count(*)
   FROM opportunities o
   JOIN companies c ON c.id=o.company_id
   LEFT JOIN buyer_segments company_segment ON company_segment.id=c.buyer_segment_id
   LEFT JOIN buyer_segments opportunity_segment ON opportunity_segment.id=o.buyer_segment_id
   WHERE coalesce(c.industry_id, company_segment.industry_id, opportunity_segment.industry_id)=i.id
     AND CASE coalesce((SELECT NULLIF(trim(geography_mode), '') FROM operator_profile WHERE id='default'), 'local_tiers')
       WHEN 'local_tiers' THEN c.geographic_tier IN (1, 2, 3)
       WHEN 'states' THEN (
         NOT EXISTS (
           SELECT 1 FROM operator_profile p
           WHERE p.id='default' AND json_valid(p.target_states_json) AND json_array_length(p.target_states_json) > 0
         )
         OR c.state IS NULL OR trim(c.state) = ''
         OR upper(trim(c.state)) IN (
           SELECT upper(trim(value))
           FROM json_each(coalesce((
             SELECT CASE WHEN json_valid(target_states_json) THEN target_states_json ELSE '[]' END
             FROM operator_profile WHERE id='default'
           ), '[]'))
         )
       )
       ELSE 1
     END
  ) AS local_opportunities_count,
  EXISTS (
    SELECT 1 FROM agent_runs r
    WHERE r.playbook='localMarketHunt' AND r.status='completed'
      AND (
        r.target_ref=i.id OR (
          r.target_ref IS NULL AND CASE WHEN json_valid(r.user_input) THEN
            CASE
              WHEN json_extract(r.user_input, '$.industry_id') IS NOT NULL THEN
                json_extract(r.user_input, '$.industry_id')=i.id
              ELSE lower(trim(json_extract(r.user_input, '$.industry')))=lower(trim(i.name))
            END
          END
        )
      )
  ) AS local_hunt_completed
`;

export function industryResearchScanned(depth: unknown): boolean {
  return depth === 'scanned' || depth === 'deep_dived';
}

export function withIndustryResearch(row: Row, active: IndustryResearch['active']): Row & { research: IndustryResearch } {
  const { value_chain_nodes_count, local_opportunities_count, local_hunt_completed, ...industry } = row;
  const research: IndustryResearch = {
    scanned: industryResearchScanned(industry.research_depth),
    deepDive: industry.research_depth === 'deep_dived',
    valueChainNodes: Number(value_chain_nodes_count),
    localOpportunities: Number(local_opportunities_count),
    localHuntCompleted: Boolean(local_hunt_completed),
    active,
  };
  return { ...industry, research };
}
