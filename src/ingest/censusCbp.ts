import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { upsertRecord } from '../db/upsert';

/** Census County Business Patterns comparisons. Suppressed values remain null. */
export interface CensusCbpRow { establishments: number | null; annualPayrollThousands: number | null; }
export interface CensusComparison { national: CensusCbpRow; metro: CensusCbpRow; locationQuotient: number | null; year: number; naics: string; cbsa: string; }
export interface CensusIndustry { id: string; name: string; naics_codes_json: string | null; }
export interface IndustryComparison { industryId: string; industryName: string; comparison: CensusComparison; }
const stableId = (key: string) => createHash('sha256').update(key).digest('hex').slice(0,32);
function numberOrNull(value: string | undefined): number | null {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  return Number(value);
}
async function fetchRow(year: number, geography: string, naics: string, signal?: AbortSignal): Promise<CensusCbpRow> {
  // CBP vintages 2018–2023 use the 2017 NAICS classification, including the
  // 2022 and 2023 datasets. Do not silently guess a predicate for other vintages.
  if (!Number.isInteger(year) || year < 2018 || year > 2023) throw new Error(`Unsupported Census CBP vintage ${year}; supported vintages are 2018–2023`);
  const params = new URLSearchParams({ get: 'NAME,ESTAB,PAYANN,NAICS2017,LFO,EMPSZES', for: geography, NAICS2017: naics, LFO: '001', EMPSZES: '001' });
  const key = process.env.CENSUS_API_KEY?.trim();
  if (!key) throw new Error('Set CENSUS_API_KEY in .env to load establishment counts.');
  params.set('key', key);
  const timeout = AbortSignal.timeout(15000);
  let response: Response;
  try {
    response = await fetch(`https://api.census.gov/data/${year}/cbp?${params}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch {
    signal?.throwIfAborted();
    throw new Error(timeout.aborted ? 'Census CBP request timed out.' : 'Census CBP request could not reach the API.');
  }
  if (response.url.includes('missing_key') || response.headers.has('x-datawebapi-keyerror')) throw new Error('Census API requires a key. Set CENSUS_API_KEY in .env and retry.');
  if (!response.ok) throw new Error(`Census CBP request failed (${response.status}); verify the dataset and your CENSUS_API_KEY.`);
  if (response.status === 204) return { establishments: null, annualPayrollThousands: null };
  let data: string[][];
  try { data = await response.json() as string[][]; }
  catch { throw new Error('Census returned a non-JSON response. Set or verify CENSUS_API_KEY in .env and retry.'); }
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('Census returned a malformed data table');
  if (data.length === 1) return { establishments: null, annualPayrollThousands: null };
  if (data.length !== 2 || !Array.isArray(data[1])) throw new Error('Census returned multiple or malformed rows for a single geography and industry');
  const header = data[0], row = data[1];
  for (const column of ['ESTAB','PAYANN','NAICS2017','LFO','EMPSZES']) if (!header.includes(column)) throw new Error(`Census response omitted ${column}`);
  if (row[header.indexOf('NAICS2017')] !== naics || row[header.indexOf('LFO')] !== '001' || row[header.indexOf('EMPSZES')] !== '001') throw new Error('Census response dimensions did not match the requested aggregate');
  return { establishments: numberOrNull(row[header.indexOf('ESTAB')]), annualPayrollThousands: numberOrNull(row[header.indexOf('PAYANN')]) };
}
function validate(cbsa: string, naics: string) {
  if (!/^\d{5}$/.test(cbsa)) throw new Error('CBSA must be a five-digit Census code');
  if (!/^\d{2,6}$/.test(naics)) throw new Error('NAICS must contain two to six digits');
}
function comparison(cbsa: string, naics: string, year: number, national: CensusCbpRow, metro: CensusCbpRow, nationalTotal: CensusCbpRow, metroTotal: CensusCbpRow): CensusComparison {
  const locationQuotient = metro.establishments != null && national.establishments && metroTotal.establishments && nationalTotal.establishments
    ? (metro.establishments / metroTotal.establishments) / (national.establishments / nationalTotal.establishments) : null;
  return { national, metro, locationQuotient, year, naics, cbsa };
}
export async function fetchCensusCbp(cbsa: string, naics: string, year = 2022, signal?: AbortSignal): Promise<CensusComparison> {
  validate(cbsa, naics);
  const metro = `metropolitan statistical area/micropolitan statistical area:${cbsa}`;
  const [national, local, totalNational, totalMetro] = await Promise.all([
    fetchRow(year, 'us:*', naics, signal), fetchRow(year, metro, naics, signal), fetchRow(year, 'us:*', '00', signal), fetchRow(year, metro, '00', signal),
  ]);
  return comparison(cbsa, naics, year, national, local, totalNational, totalMetro);
}
/** Uses one explicitly labeled representative code per industry, never sums overlapping codes. */
export async function collectCensusForIndustries(cbsa: string, industries: CensusIndustry[], signal?: AbortSignal): Promise<{results:IndustryComparison[]; warnings:string[]}> {
  validate(cbsa,'00');
  const selected = industries.flatMap(industry => {
    try { const codes:unknown = JSON.parse(industry.naics_codes_json || '[]'); const first = Array.isArray(codes) ? codes.find(code => typeof code === 'string' && /^\d{2,6}$/.test(code)) : null; return first ? [{industry, naics:first as string}] : []; }
    catch { return []; }
  });
  if (!selected.length) return {results:[], warnings:[]};
  const year=2022, metro=`metropolitan statistical area/micropolitan statistical area:${cbsa}`;
  const [totalNational,totalMetro] = await Promise.all([fetchRow(year,'us:*','00',signal),fetchRow(year,metro,'00',signal)]);
  const unique = [...new Set(selected.map(item=>item.naics))];
  const found = new Map<string,CensusComparison>();
  const warnings:string[]=[];
  for (let i=0;i<unique.length;i+=3) {
    if (signal?.aborted) throw new Error('Census request cancelled');
    const group=unique.slice(i,i+3);
    const responses=await Promise.allSettled(group.map(async naics => {
      const [national,local]=await Promise.all([fetchRow(year,'us:*',naics,signal),fetchRow(year,metro,naics,signal)]);
      return comparison(cbsa,naics,year,national,local,totalNational,totalMetro);
    }));
    responses.forEach((result,index)=>{ if(result.status==='fulfilled') found.set(group[index]!,result.value); else warnings.push(`NAICS ${group[index]}: ${String(result.reason)}`); });
  }
  return {results:selected.flatMap(({industry,naics})=>{const result=found.get(naics); return result ? [{industryId:industry.id,industryName:industry.name,comparison:result}] : []; }),warnings};
}
/** Store representative-code evidence, without presenting it as the entire industry. */
export function persistCensusComparison(db: Database, data: CensusComparison, industryId: string, runId?: string): number {
  const industry=db.query('SELECT id FROM industries WHERE id=?').get(industryId);
  if (!industry) throw new Error('Industry not found');
  const now=new Date().toISOString();
  const sourceId=stableId(`census-cbp:${data.year}`);
  upsertRecord(db,'sources',{id:sourceId,url:`https://api.census.gov/data/${data.year}/cbp`,title:`County Business Patterns ${data.year}`,publisher:'U.S. Census Bureau',source_category:'gov_stat',retrieved_at:now,run_id:runId},'public_data');
  upsertRecord(db,'industries',{
    id:industryId,
    ...(data.national.establishments != null ? {us_establishments:data.national.establishments} : {}),
    ...(data.metro.establishments != null ? {local_establishments:data.metro.establishments} : {}),
    ...(data.locationQuotient != null ? {local_location_quotient:Math.round(data.locationQuotient * 100) / 100} : {}),
    run_id:runId,
  },'public_data');
  let count=1;
  for (const [geography,row] of [['US',data.national],[`CBSA ${data.cbsa}`,data.metro]] as const) {
    for (const [metric,value,unit] of [['establishments',row.establishments,'establishments'],['annual payroll',row.annualPayrollThousands,'thousand USD']] as const) {
      if (value==null) continue;
      const id=stableId(`census:${data.year}:${data.naics}:${geography}:${metric}`);
      upsertRecord(db,'claims',{id,statement:`${data.year} CBP: ${value} ${unit} for representative NAICS ${data.naics} in ${geography}.`,metric_name:metric,metric_value:value,metric_unit:unit,period_label:String(data.year),geography,claim_type:'observed_fact',polarity:'neutral',confidence:'high',status:'current',source_id:sourceId,run_id:runId},'public_data');
      upsertRecord(db,'evidence_links',{id:stableId(`${id}:industry:${industryId}`),claim_id:id,subject_type:'industry',subject_id:industryId,polarity:'neutral',run_id:runId},'public_data');
      count+=2;
    }
  }
  return count;
}
