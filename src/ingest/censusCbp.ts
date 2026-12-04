import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { upsertRecord } from '../db/upsert';

/** Census County Business Patterns comparisons. Suppressed values remain null. */
export interface CensusCbpRow { establishments: number | null; annualPayrollThousands: number | null; }
export interface CensusComparison {
  national: CensusCbpRow;
  metro: CensusCbpRow;
  locationQuotient: number | null;
  year: number;
  naics: string;
  cbsa: string;
  geographyLabel?: string;
}
export interface CensusScope {
  mode?: 'local_tiers' | 'cities' | 'states' | 'us_national' | null;
  cbsa?: string | null;
  states?: string[] | null;
  cities?: string[] | null;
}
export interface CensusIndustry { id: string; name: string; naics_codes_json: string | null; }
export interface IndustryComparison { industryId: string; industryName: string; comparison: CensusComparison; }

const STATE_FIPS: Record<string, string> = {
  AL: '01', AK: '02', AZ: '04', AR: '05', CA: '06', CO: '08', CT: '09', DE: '10', DC: '11',
  FL: '12', GA: '13', HI: '15', ID: '16', IL: '17', IN: '18', IA: '19', KS: '20', KY: '21',
  LA: '22', ME: '23', MD: '24', MA: '25', MI: '26', MN: '27', MS: '28', MO: '29', MT: '30',
  NE: '31', NV: '32', NH: '33', NJ: '34', NM: '35', NY: '36', NC: '37', ND: '38', OH: '39',
  OK: '40', OR: '41', PA: '42', RI: '44', SC: '45', SD: '46', TN: '47', TX: '48', UT: '49',
  VT: '50', VA: '51', WA: '53', WV: '54', WI: '55', WY: '56', PR: '72',
};

const stableId = (key: string) => createHash('sha256').update(key).digest('hex').slice(0,32);
function numberOrNull(value: string | undefined): number | null {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  return Number(value);
}
function sumRows(rows: CensusCbpRow[]): CensusCbpRow {
  const estabs = rows.map(row => row.establishments).filter((v): v is number => v != null);
  const payrolls = rows.map(row => row.annualPayrollThousands).filter((v): v is number => v != null);
  return {
    establishments: estabs.length ? estabs.reduce((sum, v) => sum + v, 0) : null,
    annualPayrollThousands: payrolls.length ? payrolls.reduce((sum, v) => sum + v, 0) : null,
  };
}
function extractStateCodes(states?: string[] | null, cities?: string[] | null): string[] {
  const fromStates = (states ?? [])
    .map(code => code.trim().toUpperCase())
    .filter(code => Object.hasOwn(STATE_FIPS, code));
  if (fromStates.length) return [...new Set(fromStates)];
  const fromCities = (cities ?? [])
    .map(city => city.match(/,\s*([a-z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*$/i)?.[1]?.toUpperCase() ?? '')
    .filter(code => Object.hasOwn(STATE_FIPS, code));
  return [...new Set(fromCities)];
}
type ResolvedCensusScope =
  | { kind: 'cbsa'; cbsa: string }
  | { kind: 'states'; codes: string[] }
  | { kind: 'us_national' };

function resolveCensusScope(scopeOrCbsa: string | CensusScope): ResolvedCensusScope {
  if (typeof scopeOrCbsa === 'string') return { kind: 'cbsa', cbsa: scopeOrCbsa };
  const mode = scopeOrCbsa.mode ?? 'local_tiers';
  const cbsa = scopeOrCbsa.cbsa?.trim() ?? '';
  if ((mode === 'local_tiers' || mode === 'cities') && /^\d{5}$/.test(cbsa)) return { kind: 'cbsa', cbsa };
  if (mode === 'local_tiers') return { kind: 'cbsa', cbsa };
  if (mode === 'states') {
    const codes = extractStateCodes(scopeOrCbsa.states, scopeOrCbsa.cities);
    if (!codes.length) throw new Error('Select at least one valid US state code for state Census CBP.');
    return { kind: 'states', codes };
  }
  if (mode === 'cities') {
    const codes = extractStateCodes(scopeOrCbsa.states, scopeOrCbsa.cities);
    return codes.length ? { kind: 'states', codes } : { kind: 'us_national' };
  }
  return { kind: 'us_national' };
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
function validateNaics(naics: string) {
  if (!/^\d{2,6}$/.test(naics)) throw new Error('NAICS must contain two to six digits');
}
function validate(cbsa: string, naics: string) {
  if (!/^\d{5}$/.test(cbsa)) throw new Error('CBSA must be a five-digit Census code');
  validateNaics(naics);
}
function comparison(
  cbsa: string,
  naics: string,
  year: number,
  national: CensusCbpRow,
  metro: CensusCbpRow,
  nationalTotal: CensusCbpRow,
  metroTotal: CensusCbpRow,
  geographyLabel?: string,
): CensusComparison {
  const locationQuotient = metro.establishments != null && national.establishments && metroTotal.establishments && nationalTotal.establishments
    ? (metro.establishments / metroTotal.establishments) / (national.establishments / nationalTotal.establishments) : null;
  return { national, metro, locationQuotient, year, naics, cbsa, ...(geographyLabel ? { geographyLabel } : {}) };
}
export async function fetchCensusCbp(cbsa: string, naics: string, year = 2022, signal?: AbortSignal): Promise<CensusComparison> {
  validate(cbsa, naics);
  const metro = `metropolitan statistical area/micropolitan statistical area:${cbsa}`;
  const [national, local, totalNational, totalMetro] = await Promise.all([
    fetchRow(year, 'us:*', naics, signal), fetchRow(year, metro, naics, signal), fetchRow(year, 'us:*', '00', signal), fetchRow(year, metro, '00', signal),
  ]);
  return comparison(cbsa, naics, year, national, local, totalNational, totalMetro);
}
export async function fetchCensusCbpForScope(scope: CensusScope, naics: string, year = 2022, signal?: AbortSignal): Promise<CensusComparison> {
  validateNaics(naics);
  const resolved = resolveCensusScope(scope);
  if (resolved.kind === 'cbsa') return fetchCensusCbp(resolved.cbsa, naics, year, signal);
  if (resolved.kind === 'states') {
    const fipsList = resolved.codes.map(code => STATE_FIPS[code]!);
    const [national, totalNational, stateRows, stateTotalRows] = await Promise.all([
      fetchRow(year, 'us:*', naics, signal),
      fetchRow(year, 'us:*', '00', signal),
      Promise.all(fipsList.map(fips => fetchRow(year, `state:${fips}`, naics, signal))),
      Promise.all(fipsList.map(fips => fetchRow(year, `state:${fips}`, '00', signal))),
    ]);
    const label = resolved.codes.length === 1 ? `State ${resolved.codes[0]}` : `States ${resolved.codes.join(', ')}`;
    return comparison(resolved.codes.join(','), naics, year, national, sumRows(stateRows), totalNational, sumRows(stateTotalRows), label);
  }
  const national = await fetchRow(year, 'us:*', naics, signal);
  return {
    national,
    metro: { establishments: null, annualPayrollThousands: null },
    locationQuotient: null,
    year,
    naics,
    cbsa: 'US',
    geographyLabel: 'US',
  };
}
/** Uses one explicitly labeled representative code per industry, never sums overlapping codes. */
export async function collectCensusForIndustries(scopeOrCbsa: string | CensusScope, industries: CensusIndustry[], signal?: AbortSignal): Promise<{results:IndustryComparison[]; warnings:string[]}> {
  const resolved = resolveCensusScope(scopeOrCbsa);
  if (resolved.kind === 'cbsa') validate(resolved.cbsa, '00');
  const selected = industries.flatMap(industry => {
    try { const codes:unknown = JSON.parse(industry.naics_codes_json || '[]'); const first = Array.isArray(codes) ? codes.find(code => typeof code === 'string' && /^\d{2,6}$/.test(code)) : null; return first ? [{industry, naics:first as string}] : []; }
    catch { return []; }
  });
  if (!selected.length) return {results:[], warnings:[]};
  const year = 2022;
  const unique = [...new Set(selected.map(item => item.naics))];
  const found = new Map<string, CensusComparison>();
  const warnings: string[] = [];

  if (resolved.kind === 'us_national') {
    for (let i = 0; i < unique.length; i += 3) {
      if (signal?.aborted) throw new Error('Census request cancelled');
      const group = unique.slice(i, i + 3);
      const responses = await Promise.allSettled(group.map(async naics => {
        const national = await fetchRow(year, 'us:*', naics, signal);
        return {
          national,
          metro: { establishments: null, annualPayrollThousands: null },
          locationQuotient: null,
          year,
          naics,
          cbsa: 'US',
          geographyLabel: 'US',
        } satisfies CensusComparison;
      }));
      responses.forEach((result, index) => {
        if (result.status === 'fulfilled') found.set(group[index]!, result.value);
        else warnings.push(`NAICS ${group[index]}: ${String(result.reason)}`);
      });
    }
  } else if (resolved.kind === 'states') {
    const fipsList = resolved.codes.map(code => STATE_FIPS[code]!);
    const label = resolved.codes.length === 1 ? `State ${resolved.codes[0]}` : `States ${resolved.codes.join(', ')}`;
    const cbsaKey = resolved.codes.join(',');
    const [totalNational, stateTotalRows] = await Promise.all([
      fetchRow(year, 'us:*', '00', signal),
      Promise.all(fipsList.map(fips => fetchRow(year, `state:${fips}`, '00', signal))),
    ]);
    const totalState = sumRows(stateTotalRows);
    for (let i = 0; i < unique.length; i += 3) {
      if (signal?.aborted) throw new Error('Census request cancelled');
      const group = unique.slice(i, i + 3);
      const responses = await Promise.allSettled(group.map(async naics => {
        const [national, stateRows] = await Promise.all([
          fetchRow(year, 'us:*', naics, signal),
          Promise.all(fipsList.map(fips => fetchRow(year, `state:${fips}`, naics, signal))),
        ]);
        return comparison(cbsaKey, naics, year, national, sumRows(stateRows), totalNational, totalState, label);
      }));
      responses.forEach((result, index) => {
        if (result.status === 'fulfilled') found.set(group[index]!, result.value);
        else warnings.push(`NAICS ${group[index]}: ${String(result.reason)}`);
      });
    }
  } else {
    const metro = `metropolitan statistical area/micropolitan statistical area:${resolved.cbsa}`;
    const [totalNational, totalMetro] = await Promise.all([fetchRow(year, 'us:*', '00', signal), fetchRow(year, metro, '00', signal)]);
    for (let i = 0; i < unique.length; i += 3) {
      if (signal?.aborted) throw new Error('Census request cancelled');
      const group = unique.slice(i, i + 3);
      const responses = await Promise.allSettled(group.map(async naics => {
        const [national, local] = await Promise.all([fetchRow(year, 'us:*', naics, signal), fetchRow(year, metro, naics, signal)]);
        return comparison(resolved.cbsa, naics, year, national, local, totalNational, totalMetro);
      }));
      responses.forEach((result, index) => {
        if (result.status === 'fulfilled') found.set(group[index]!, result.value);
        else warnings.push(`NAICS ${group[index]}: ${String(result.reason)}`);
      });
    }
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
  const localLabel = /^\d{5}$/.test(data.cbsa) ? `CBSA ${data.cbsa}` : (data.geographyLabel || data.cbsa);
  const geographies: (readonly [string, CensusCbpRow])[] = localLabel === 'US'
    ? [['US', data.national]]
    : [['US', data.national], [localLabel, data.metro]];
  for (const [geography,row] of geographies) {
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
