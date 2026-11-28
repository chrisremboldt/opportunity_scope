import { FormEvent, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, money, obj, post, rows, str } from '../client';
import Drawer from './Drawer';

function parseWeights(raw: unknown): Record<string, Record<string, number> | number> {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, Record<string, number> | number>) : {};
  } catch {
    return {};
  }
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
  const [homeCity, setHomeCity] = useState(str(profile.home_city));
  const [homeState, setHomeState] = useState(str(profile.home_state));
  const [regionLabel, setRegionLabel] = useState(str(profile.home_region_label));
  const [cbsaCode, setCbsaCode] = useState(str(profile.cbsa_code));
  const [tier1Radius, setTier1Radius] = useState(str(profile.tier1_radius_minutes, '45'));
  const [tier2Radius, setTier2Radius] = useState(str(profile.tier2_radius_minutes, '90'));
  const [tier3Radius, setTier3Radius] = useState(str(profile.tier3_radius_minutes, '240'));
  const [budget, setBudget] = useState(str(profile.spendable_bd_budget_usd));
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
      await api('/profile', {
        method: 'PUT',
        body: JSON.stringify({
          headline: headline || null,
          home_city: homeCity || null,
          home_state: homeState || null,
          home_region_label: regionLabel || null,
          cbsa_code: cbsaCode.trim() || null,
          tier1_radius_minutes: Number(tier1Radius) || 45,
          tier2_radius_minutes: Number(tier2Radius) || 90,
          tier3_radius_minutes: Number(tier3Radius) || 240,
          spendable_bd_budget_usd: Number(budget),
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
      <p className="drawer-intro">Your operator pack, geography tiers, offerings, and weights parameterize every research run and score.</p>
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

      <div className="inline-form" style={{ marginBottom: 10 }}>
        <label style={{ flex: 1 }}>
          Home city
          <input value={homeCity} onChange={e => setHomeCity(e.target.value)} />
        </label>
        <label style={{ width: 72 }}>
          State
          <input value={homeState} onChange={e => setHomeState(e.target.value)} />
        </label>
        <label style={{ width: 96 }}>
          CBSA
          <input className="mono" value={cbsaCode} onChange={e => setCbsaCode(e.target.value)} placeholder="5 digits" />
        </label>
      </div>

      <label>
        Market / region label
        <input value={regionLabel} onChange={e => setRegionLabel(e.target.value)} />
      </label>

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
        Spendable business development budget (USD)
        <input type="number" min="0" value={budget} onChange={e => setBudget(e.target.value)} />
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
        Operator thesis & calibration notes (`pack/operator_thesis.md`)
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
            Commit & push workspace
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
