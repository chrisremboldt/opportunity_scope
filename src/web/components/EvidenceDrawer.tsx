import { useQuery } from '@tanstack/react-query';
import { api, obj, rows, str } from '../client';
import Drawer from './Drawer';

export default function EvidenceDrawer({ subject, onClose }: { subject: { type: string; id: string }; onClose: () => void }) {
  const { data } = useQuery({
    queryKey: ['evidence', subject],
    queryFn: () => api(`/evidence/${subject.type}/${subject.id}`),
  });
  const evidence = obj(data);
  const claims = rows(evidence.claims);
  const sources = rows(evidence.sources);

  return (
    <Drawer title="Evidence" onClose={onClose}>
      <p className="drawer-intro">Attributable claims, epistemic types, primary sources, and saved excerpts behind this record.</p>
      {claims.length ? (
        claims.map((claim, n) => {
          const polarity = str(claim.polarity, 'neutral');
          const claimType = str(claim.claim_type, 'claim');
          const tone =
            polarity === 'contradicting'
              ? 'badge--attention'
              : claimType === 'hypothesis'
                ? 'badge--advisory'
                : claimType === 'customer_confirmed'
                  ? 'badge--pass'
                  : 'badge--planned';
          return (
            <div className="evidence-item" key={str(claim.id, String(n))}>
              <div className="opp-controls">
                <span className={`badge ${tone}`}>{claimType.replaceAll('_', ' ')}</span>
                <span className="badge">{polarity}</span>
                {claim.metric_value != null && (
                  <span className="badge badge--planned mono">
                    {str(claim.metric_name ? `${claim.metric_name}: ` : '')}
                    {str(claim.metric_value)}
                    {claim.metric_unit ? ` ${str(claim.metric_unit)}` : ''}
                  </span>
                )}
              </div>
              <p>{str(claim.statement)}</p>
              <small>
                {str(claim.confidence, 'medium')} confidence
                {claim.period_label ? ` · ${str(claim.period_label)}` : ''}
                {claim.geography ? ` · ${str(claim.geography)}` : ''}
              </small>
            </div>
          );
        })
      ) : (
        <p className="empty-inline">No claims linked yet. Run research to attach verifiable evidence.</p>
      )}

      <h3>Sources ({sources.length})</h3>
      {sources.length ? (
        sources.map((source, n) => (
          <div className="opp-card" key={str(source.id, String(n))}>
            <div>
              {source.url ? (
                <a href={str(source.url)} target="_blank" rel="noreferrer">
                  {str(source.title, 'Source')} ↗
                </a>
              ) : (
                <strong>{str(source.title, 'Source')}</strong>
              )}
              <p className="mono muted">
                {[
                  source.publisher,
                  source.source_category,
                  source.published_at ? `pub ${str(source.published_at).slice(0, 10)}` : null,
                  `ret ${str(source.retrieved_at).slice(0, 10)}`,
                ]
                  .filter(Boolean)
                  .map(String)
                  .join(' · ')}
              </p>
              {!!source.excerpt_text && (
                <details>
                  <summary>Saved source excerpt</summary>
                  <pre className="mono" style={{ marginTop: 6, padding: 8, background: 'var(--paper)', border: '1px solid var(--line)', borderRadius: 6, whiteSpace: 'pre-wrap', fontSize: 11 }}>
                    {str(source.excerpt_text)}
                  </pre>
                </details>
              )}
            </div>
          </div>
        ))
      ) : (
        <p className="empty-inline">No external sources linked yet.</p>
      )}
    </Drawer>
  );
}
