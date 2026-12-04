import { isTimeZone } from '../shared/dates';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { capabilitySchema, offeringSchema } from '../shared/schemas';
const optionalAmount=z.number().finite().nonnegative().nullable().optional();
const packProfile=z.object({name:z.string().min(1),geography_mode:z.enum(['local_tiers','cities','states','us_national']).optional(),target_states:z.array(z.string().trim().regex(/^[a-z]{2}$/i).transform(v=>v.toUpperCase())).nullable().optional(),target_cities:z.array(z.string().max(2000)).nullable().optional(),home_city:z.string().nullable().optional(),home_state:z.string().nullable().optional(),home_time_zone:z.string().refine(isTimeZone,'Use a valid IANA time zone').nullable().optional(),origin_zip:z.string().nullable().optional(),cbsa_code:z.string().regex(/^\d{5}$/).nullable().optional(),min_engagement_usd:optionalAmount,target_engagement_usd:optionalAmount,target_buyer_revenue_min_usd:optionalAmount,target_buyer_revenue_max_usd:optionalAmount,target_buyer_employee_min:z.number().int().nonnegative().nullable().optional(),target_buyer_employee_max:z.number().int().nonnegative().nullable().optional(),prefer_owner_led_buyers:z.union([z.boolean(),z.literal(0),z.literal(1)]).optional(),allow_cold_outreach:z.union([z.boolean(),z.literal(0),z.literal(1)]).optional(),spendable_bd_budget_usd:optionalAmount,auto_git_sync:z.union([z.boolean(),z.literal(0),z.literal(1)]).optional()}).passthrough();
export type Row = Record<string, unknown>;
export function readPack<T>(workspaceDir: string, name: string, fallback: T): T {
  const path = join(workspaceDir,'pack',name); return existsSync(path) ? JSON.parse(readFileSync(path,'utf8')) as T : fallback;
}
export function loadPack(workspaceDir: string) {
  const thesis = join(workspaceDir,'pack','operator_thesis.md');
  const profile=readPack<unknown>(workspaceDir,'profile.json',null);
  const capabilities=readPack<unknown>(workspaceDir,'capabilities.json',[]);
  const offerings=readPack<unknown>(workspaceDir,'offerings.json',[]);
  const industries=readPack<unknown>(workspaceDir,'industries.json',null);
  const localOrgs=readPack<unknown>(workspaceDir,'local_orgs.json',[]);
  return {
    profile:profile === null ? null : packProfile.parse(profile) as Row,
    capabilities:z.array(capabilitySchema).parse(capabilities) as Row[],
    offerings:z.array(offeringSchema).parse(offerings) as Row[],
    industries:industries === null ? null : z.array(z.object({name:z.string().min(1),slug:z.string().min(1),aliases:z.array(z.string().min(1)).optional()}).passthrough()).parse(industries) as Row[],
    localOrgs:z.array(z.object({name:z.string().min(1)}).passthrough()).parse(localOrgs) as Row[],
    thesis: existsSync(thesis) ? readFileSync(thesis,'utf8') : ''
  };
}
export function writePack(workspaceDir: string, name: string, value: unknown): void { writeFileSync(join(workspaceDir,'pack',name), JSON.stringify(value,null,2)+'\n'); }
