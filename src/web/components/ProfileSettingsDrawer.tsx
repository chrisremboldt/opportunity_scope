import { FormEvent, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, money, obj, post, rows, str } from '../client';
import Drawer from './Drawer';

type GeographyMode = 'local_tiers' | 'cities' | 'states' | 'us_national';

function parseWeights(raw: unknown): Record<string, Record<string, number> | number> {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, Record<string, number> | number>) : {};
  } catch {
    return {};
  }
}

function readJsonList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(v => String(v).trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(v => String(v).trim()).filter(Boolean);
    } catch {
      return raw.split(/[,;\n]+/).map(v => v.trim()).filter(Boolean);
    }
  }
  return [];
}

function formatCitiesInput(raw: unknown): string {
  const list = readJsonList(raw);
  return list.some(item => item.includes(',')) ? list.join('; ') : list.join(', ');
}

function parseCitiesInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (/[;\n]/.test(trimmed)) {
    return trimmed.split(/[;\n]+/).map(s => s.trim()).filter(Boolean);
  }
  const matches = trimmed.match(/[^,]+,\s*[A-Za-z]{2}(?=\s*,|$)|[^,]+/g);
  return (matches ?? [trimmed]).map(s => s.trim()).filter(Boolean);
}

function toFlag(raw: unknown): boolean {
  return raw === true || raw === 1 || raw === '1';
}

function numOrNull(raw: string, integerOnly = false): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return null;
  return integerOnly ? Math.round(n) : n;
}

export default function ProfileSettingsDrawer({ profile, onClose }: { profile: Record<string, unknown>; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['workspace-status'], queryFn: () => api('/workspace/status') });
  const capabilities = useQuery({ queryKey: ['capabilities'], queryFn: () => api('/capabilities') });
  const offerings = useQuery({ queryKey: ['offerings'], queryFn: () => api('/offerings') });
  const backups = useQuery({ queryKey: ['backups'], queryFn: () => api('/backups') });
  const status = obj(data);
  const client = useQueryClient();

  const [message, setMessage] = useState('');
  const [headline, setHeadline] = useState(str(profile.headline));
  const [geographyMode, setGeographyMode] = useState<GeographyMode>(() => {
    const mode = str(profile.geography_mode, 'local_tiers');
    return ['local_tiers', 'cities', 'states', 'us_national'].includes(mode) ? (mode as GeographyMode) : 'local_tiers';
  });
  const [targetStates, setTargetStates] = useState(() => readJsonList(profile.target_states ?? profile.target_states_json).join(', '));
  const [targetCities, setTargetCities] = useState(() => formatCitiesInput(profile.target_cities ?? profile.target_cities_json));
  const [homeCity, setHomeCity] = useState(str(profile.home_city));
  const [homeState, setHomeState] = useState(str(profile.home_state));
  const [regionLabel, setRegionLabel] = useState(str(profile.home_region_label));
  const [timeZone, setTimeZone] = useState(str(profile.home_time_zone));
  const [cbsaCode, setCbsaCode] = useState(str(profile.cbsa_code));
  const [tier1Radius, setTier1Radius] = useState(str(profile.tier1_radius_minutes, '45'));
  const [tier2Radius, setTier2Radius] = useState(str(profile.tier2_radius_minutes, '90'));
  const [tier3Radius, setTier3Radius] = useState(str(profile.tier3_radius_minutes, '240'));
  const [tier1Cities, setTier1Cities] = useState(() => formatCitiesInput(profile.tier1_cities ?? profile.tier1_cities_json));
  const [tier2Cities, setTier2Cities] = useState(() => formatCitiesInput(profile.tier2_cities ?? profile.tier2_cities_json));
  const [tier3Cities, setTier3Cities] = useState(() => formatCitiesInput(profile.tier3_cities ?? profile.tier3_cities_json));
  const [minEngagement, setMinEngagement] = useState(profile.min_engagement_usd != null ? String(profile.min_engagement_usd) : '');
  const [targetEngagement, setTargetEngagement] = useState(profile.target_engagement_usd != null ? String(profile.target_engagement_usd) : '');
  const [weeklyHours, setWeeklyHours] = useState(profile.weekly_hours_available != null ? String(profile.weekly_hours_available) : '');
  const [budget, setBudget] = useState(str(profile.spendable_bd_budget_usd));
  const [minEmployees, setMinEmployees] = useState(profile.target_buyer_employee_min != null ? String(profile.target_buyer_employee_min) : '');
  const [maxEmployees, setMaxEmployees] = useState(profile.target_buyer_employee_max != null ? String(profile.target_buyer_employee_max) : '');
  const [minRevenue, setMinRevenue] = useState(profile.target_buyer_revenue_min_usd != null ? String(profile.target_buyer_revenue_min_usd) : '');
  const [maxRevenue, setMaxRevenue] = useState(profile.target_buyer_revenue_max_usd != null ? String(profile.target_buyer_revenue_max_usd) : '');
  const [preferOwnerLed, setPreferOwnerLed] = useState(() => toFlag(profile.prefer_owner_led_buyers));
  const [allowColdOutreach, setAllowColdOutreach] = useState(() => toFlag(profile.allow_cold_outreach));
  const [weights, setWeights] = useState(str(profile.scoring_weights_json, '{}'));
  const [minCoverage, setMinCoverage] = useState(() => {
    const w = parseWeights(profile.scoring_weights_json);
    return typeof w.min_coverage_threshold === 'number' ? String(Math.round(w.min_coverage_threshold * 100)) : '40';
  });
  const [thesis, setThesis] = useState(str(profile.operator_thesis_md));

  const [capName, setCapName] = useState('');
  const [capCategory, setCapCategory] = useState('operations');
  const [capKind, setCapKind] = useState<'delivery' | 'commercial_relationship' | 'domain'>('delivery');
  const [capProf, setCapProf] = useState('5');

  const [offName, setOffName] = useState('');
  const [offType, setOffType] = useState('diagnostic_advisory');
  const [offMin, setOffMin] = useState('5000');
  const [offMax, setOffMax] = useState('15000');

  const save = async () => {
    try {
      const parsed = JSON.parse(weights || '{}') as Record<string, unknown>;
      parsed.min_coverage_threshold = Math.max(0, Math.min(1, Number(minCoverage) / 100));
      const nextWeights = JSON.stringify(parsed, null, 2);
      setWeights(nextWeights);
      const parsedStates = targetStates
        .split(/[\s,;]+/)
        .map(s => s.trim().toUpperCase())
        .filter(Boolean);
      await api('/profile', {
        method: 'PUT',
        body: JSON.stringify({
          headline: headline.trim() || null,
          geography_mode: geographyMode,
          target_states: parsedStates,
          target_cities: parseCitiesInput(targetCities),
          home_city: homeCity.trim() || null,
          home_state: homeState.trim() || null,
          home_region_label: regionLabel.trim() || null,
          home_time_zone: timeZone.trim() || null,
          cbsa_code: cbsaCode.trim() || null,
          tier1_radius_minutes: Number(tier1Radius) || 45,
          tier2_radius_minutes: Number(tier2Radius) || 90,
          tier3_radius_minutes: Number(tier3Radius) || 240,
          tier1_cities: parseCitiesInput(tier1Cities),
          tier2_cities: parseCitiesInput(tier2Cities),
          tier3_cities: parseCitiesInput(tier3Cities),
          weekly_hours_available: numOrNull(weeklyHours),
          min_engagement_usd: numOrNull(minEngagement),
          target_engagement_usd: numOrNull(targetEngagement),
          target_buyer_employee_min: numOrNull(minEmployees, true),
          target_buyer_employee_max: numOrNull(maxEmployees, true),
          target_buyer_revenue_min_usd: numOrNull(minRevenue),
          target_buyer_revenue_max_usd: numOrNull(maxRevenue),
          prefer_owner_led_buyers: preferOwnerLed,
          allow_cold_outreach: allowColdOutreach,
          spendable_bd_budget_usd: Number(budget) || 0,
          scoring_weights_json: nextWeights,
          operator_thesis_md: thesis,
        }),
      });
      await client.invalidateQueries();
      setMessage('Profile saved, workspace pack updated, and scores recomputed.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save profile');
    }
  };

  const addCapability = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post('/capabilities', {
        name: capName,
        category: capCategory,
        kind: capKind,
        proficiency: Number(capProf),
      });
      setCapName('');
      await capabilities.refetch();
      setMessage('Capability added to workspace pack.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not add capability');
    }
  };

  const removeCapability = async (id: string) => {
    try {
      await api(`/capabilities/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await capabilities.refetch();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not remove capability');
    }
  };

  const addOffering = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post('/offerings', {
        name: offName,
        offering_type: offType,
        typical_price_min_usd: Number(offMin) || null,
        typical_price_max_usd: Number(offMax) || null,
        solo_deliverable: true,
      });
      setOffName('');
      await offerings.refetch();
      setMessage('Offering added to workspace pack.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not add offering');
    }
  };

  const removeOffering = async (id: string) => {
    try {
      await api(`/offerings/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await offerings.refetch();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not remove offering');
    }
  };

  const sync = async () => {
    try {
      const synced = obj(await post('/workspace/git-sync', { summary: 'workspace update', push: true }));
      await client.invalidateQueries({ queryKey: ['workspace-status'] });
      setMessage(synced.pushed ? 'Workspace pushed.' : synced.committed ? 'Workspace committed locally.' : 'Workspace is up to date.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not sync workspace');
    }
  };

  const createBackup = async () => {
    try {
      const created = obj(await post('/backups/export', {}));
      await backups.refetch();
      setMessage(`Backup saved: ${str(created.name ?? created.path)}`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not export backup');
    }
  };

  const restoreBackup = async (name: string) => {
    try {
      await post('/backups/restore', { name });
      await client.invalidateQueries();
      setMessage(`Restored ${name}.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not restore backup');
    }
  };

  return (
    <Drawer title="Profile & weights" onClose={onClose}>
      <p className="drawer-intro">Your operator pack, geographic scope, ideal buyer bounds, offerings, and weights parameterize every research run and score.</p>
      <div className="settings-card">
        <span className="meta-label">OPERATOR PACK</span>
        <h3>{str(profile.name, 'Your profile')}</h3>
        <p>
          {[profile.home_city, profile.home_state].filter(Boolean).map(String).join(', ')}
          {profile.cbsa_code ? ` · CBSA ${str(profile.cbsa_code)}` : ''}
        </p>
      </div>

      <label>
        Headline
        <input value={headline} onChange={e => setHeadline(e.target.value)} />
      </label>

      <label>
        Geographic scope
        <select value={geographyMode} onChange={e => setGeographyMode(e.target.value as GeographyMode)}>
          <option value="local_tiers">Local drive-time tiers (around home base)</option>
          <option value="cities">Specific US cities</option>
          <option value="states">State-by-state</option>
          <option value="us_national">Entire US (nationwide)</option>
        </select>
      </label>

      {geographyMode === 'states' && (
        <label>
          Target states
          <input
            value={targetStates}
            onChange={e => setTargetStates(e.target.value)}
            placeholder="Comma-separated 2-letter codes, e.g. NC, SC, VA"
          />
        </label>
      )}

      {geographyMode === 'cities' && (
        <label>
          Target cities
          <input
            value={targetCities}
            onChange={e => setTargetCities(e.target.value)}
            placeholder="e.g. Raleigh, NC; Charlotte, NC; Atlanta, GA"
          />
        </label>
      )}

      <div className="inline-form" style={{ marginBottom: 10 }}>
        <label style={{ flex: 1 }}>
          Home city
          <input value={homeCity} onChange={e => setHomeCity(e.target.value)} />
        </label>
        <label style={{ width: 72 }}>
          State
          <input maxLength={2} value={homeState} onChange={e => setHomeState(e.target.value)} />
        </label>
        <label style={{ width: 96 }}>
          CBSA
          <input className="mono" value={cbsaCode} onChange={e => setCbsaCode(e.target.value)} placeholder="5 digits" />
        </label>
      </div>

      <div className="inline-form" style={{ marginBottom: 10 }}>
        <label style={{ flex: 1 }}>
          Market / region label
          <input value={regionLabel} onChange={e => setRegionLabel(e.target.value)} placeholder="e.g. Research Triangle" />
        </label>
        <label style={{ flex: 1 }}>
          Time zone
          <input className="mono" value={timeZone} onChange={e => setTimeZone(e.target.value)} placeholder="America/New_York" />
        </label>
      </div>

      {geographyMode === 'local_tiers' && (
        <>
          <div className="inline-form" style={{ marginBottom: 10 }}>
            <label style={{ flex: 1 }}>
              Tier 1 (min)
              <input type="number" min="5" value={tier1Radius} onChange={e => setTier1Radius(e.target.value)} />
            </label>
            <label style={{ flex: 1 }}>
              Tier 2 (min)
              <input type="number" min="15" value={tier2Radius} onChange={e => setTier2Radius(e.target.value)} />
            </label>
            <label style={{ flex: 1 }}>
              Tier 3 (min)
              <input type="number" min="30" value={tier3Radius} onChange={e => setTier3Radius(e.target.value)} />
            </label>
          </div>
          <label>
            Tier 1 cities
            <input value={tier1Cities} onChange={e => setTier1Cities(e.target.value)} placeholder="Comma-separated immediate metro cities" />
          </label>
          <label>
            Tier 2 cities
            <input value={tier2Cities} onChange={e => setTier2Cities(e.target.value)} placeholder="Comma-separated regional cities" />
          </label>
          <label>
            Tier 3 cities
            <input value={tier3Cities} onChange={e => setTier3Cities(e.target.value)} placeholder="Comma-separated driveable / overnight cities" />
          </label>
        </>
      )}

      <h3>Engagement, capacity &amp; buyer fit</h3>
      <div className="inline-form" style={{ marginBottom: 10 }}>
        <label style={{ flex: 1 }}>
          Minimum engagement (USD)
          <input type="number" min="0" value={minEngagement} onChange={e => setMinEngagement(e.target.value)} placeholder="e.g. 5000" />
        </label>
        <label style={{ flex: 1 }}>
          Target engagement (USD)
          <input type="number" min="0" value={targetEngagement} onChange={e => setTargetEngagement(e.target.value)} placeholder="e.g. 25000" />
        </label>
      </div>

      <div className="inline-form" style={{ marginBottom: 10 }}>
        <label style={{ flex: 1 }}>
          Weekly hours
          <input type="number" min="0" step="0.5" value={weeklyHours} onChange={e => setWeeklyHours(e.target.value)} placeholder="e.g. 25" />
        </label>
        <label style={{ flex: 1 }}>
          Spendable business development budget (USD)
          <input type="number" min="0" value={budget} onChange={e => setBudget(e.target.value)} />
        </label>
      </div>

      <div className="inline-form" style={{ marginBottom: 10 }}>
        <label style={{ flex: 1 }}>
          Min buyer employees
          <input type="number" min="0" value={minEmployees} onChange={e => setMinEmployees(e.target.value)} placeholder="Optional" />
        </label>
        <label style={{ flex: 1 }}>
          Max buyer employees
          <input type="number" min="0" value={maxEmployees} onChange={e => setMaxEmployees(e.target.value)} placeholder="Optional" />
        </label>
      </div>

      <div className="inline-form" style={{ marginBottom: 10 }}>
        <label style={{ flex: 1 }}>
          Min buyer revenue (USD)
          <input type="number" min="0" value={minRevenue} onChange={e => setMinRevenue(e.target.value)} placeholder="Optional" />
        </label>
        <label style={{ flex: 1 }}>
          Max buyer revenue (USD)
          <input type="number" min="0" value={maxRevenue} onChange={e => setMaxRevenue(e.target.value)} placeholder="Optional" />
        </label>
      </div>

      <label className="coverage-toggle" style={{ display: 'flex', margin: '4px 0 6px' }}>
        <input type="checkbox" checked={preferOwnerLed} onChange={e => setPreferOwnerLed(e.target.checked)} />
        <span>Prefer owner-led independent buyers</span>
      </label>

      <label className="coverage-toggle" style={{ display: 'flex', margin: '0 0 12px' }}>
        <input type="checkbox" checked={allowColdOutreach} onChange={e => setAllowColdOutreach(e.target.checked)} />
        <span>Include outbound-reachable buyers (allow cold channels)</span>
      </label>

      <label>
        Minimum briefing evidence coverage ({minCoverage}%)
        <input type="range" min="0" max="100" step="5" value={minCoverage} onChange={e => setMinCoverage(e.target.value)} />
      </label>

      <details>
        <summary>Advanced scoring weights (JSON)</summary>
        <textarea className="mono" rows={7} value={weights} onChange={e => setWeights(e.target.value)} />
      </details>

      <label>
        Operator thesis &amp; calibration notes (`pack/operator_thesis.md`)
        <textarea rows={4} value={thesis} onChange={e => setThesis(e.target.value)} />
      </label>

      <button className="primary" onClick={() => void save()}>
        Save changes
      </button>

      <h3>Capabilities ({rows(capabilities.data).length})</h3>
      {rows(capabilities.data).map(cap => (
        <div className="list-row" key={str(cap.id)}>
          <div>
            <strong>{str(cap.name)}</strong>
            <p className="mono">
              {str(cap.kind)} · {str(cap.proficiency)}/5
            </p>
          </div>
          <button className="text-button" onClick={() => void removeCapability(str(cap.id))}>
            Remove
          </button>
        </div>
      ))}
      <details>
        <summary>+ Add capability</summary>
        <form onSubmit={e => void addCapability(e)}>
          <label>
            Capability name
            <input required value={capName} onChange={e => setCapName(e.target.value)} />
          </label>
          <div className="inline-form">
            <input placeholder="Category" value={capCategory} onChange={e => setCapCategory(e.target.value)} />
            <select value={capKind} onChange={e => setCapKind(e.target.value as typeof capKind)}>
              <option value="delivery">Delivery</option>
              <option value="commercial_relationship">Commercial / relationship</option>
              <option value="domain">Domain</option>
            </select>
            <input type="number" min="1" max="5" value={capProf} onChange={e => setCapProf(e.target.value)} style={{ width: 64 }} />
          </div>
          <button className="outline">Add capability</button>
        </form>
      </details>

      <h3>Commercial offerings ({rows(offerings.data).length})</h3>
      {rows(offerings.data).map(off => (
        <div className="list-row" key={str(off.id)}>
          <div>
            <strong>{str(off.name)}</strong>
            <p className="mono">
              {str(off.offering_type).replaceAll('_', ' ')} · {money(off.typical_price_min_usd)}–{money(off.typical_price_max_usd)}
            </p>
          </div>
          <button className="text-button" onClick={() => void removeOffering(str(off.id))}>
            Remove
          </button>
        </div>
      ))}
      <details>
        <summary>+ Add commercial offering</summary>
        <form onSubmit={e => void addOffering(e)}>
          <label>
            Offering name
            <input required value={offName} onChange={e => setOffName(e.target.value)} />
          </label>
          <div className="inline-form">
            <select value={offType} onChange={e => setOffType(e.target.value)}>
              <option value="diagnostic_advisory">Diagnostic / advisory</option>
              <option value="project_service">Project service</option>
              <option value="custom_implementation">Custom implementation</option>
              <option value="retainer_managed">Managed retainer</option>
              <option value="training_workshop">Training / workshop</option>
              <option value="product_licensing">Product licensing</option>
              <option value="fractional_or_employment">Fractional / employment</option>
              <option value="partnership">Partnership</option>
            </select>
            <input type="number" min="0" placeholder="Min USD" value={offMin} onChange={e => setOffMin(e.target.value)} />
            <input type="number" min="0" placeholder="Max USD" value={offMax} onChange={e => setOffMax(e.target.value)} />
          </div>
          <button className="outline">Add offering</button>
        </form>
      </details>

      <h3>Workspace sync</h3>
      <p className="muted">
        {status.isGitRepo
          ? `Git repository · branch ${str(status.branch, 'main')} (${rows(status.dirtyFiles).length || (Array.isArray(status.dirtyFiles) ? status.dirtyFiles.length : 0)} pending files)`
          : 'This workspace directory is not a Git repository.'}
      </p>
      {!!status.isGitRepo && (
        <div className="inline-actions">
          <button className="outline" onClick={() => void sync()}>
            Commit &amp; push workspace
          </button>
        </div>
      )}

      <h3>SQLite snapshots</h3>
      <div className="inline-actions">
        <button className="outline" onClick={() => void createBackup()}>
          Export SQLite backup
        </button>
      </div>
      {rows(backups.data).slice(0, 4).map(item => (
        <div className="list-row" key={str(item.name)}>
          <div>
            <strong className="mono">{str(item.name)}</strong>
            <p>{str(item.created_at).slice(0, 19).replace('T', ' ')}</p>
          </div>
          <button className="outline" onClick={() => void restoreBackup(str(item.name))}>
            Restore
          </button>
        </div>
      ))}
      {message && <p role="status">{message}</p>}
    </Drawer>
  );
}
