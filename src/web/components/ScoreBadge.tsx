import { num, str } from '../client';

function parseDimensions(raw: unknown): [string, number | null][] {
  if (!raw) return [];
  try {
    const obj = typeof raw === 'string' ? (JSON.parse(raw) as Record<string, unknown>) : (raw as Record<string, unknown>);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
    return Object.entries(obj).map(([key, val]) => [key, typeof val === 'number' ? val : null]);
  } catch {
    return [];
  }
}

export default function ScoreBadge({
  score,
  coverage,
  dimensions,
  isOverride,
  overrideReason,
}: {
  score: unknown;
  coverage: unknown;
  dimensions?: unknown;
  isOverride?: unknown;
  overrideReason?: unknown;
}) {
  if (score == null) {
    return (
      <span className="score muted" title="Not enough verified dimensions yet to compute a score">
        Needs signal
      </span>
    );
  }
  const percent = Math.round(num(coverage) * 100);
  const low = percent < 40;
  const parsed = parseDimensions(dimensions);
  const breakdown = parsed.length
    ? '\n' + parsed.map(([k, v]) => `• ${k.replaceAll('_', ' ')}: ${v == null ? 'unknown' : `${v}/5`}`).join('\n')
    : '';
  const manual = Number(isOverride) === 1 ? ` · Manual override${overrideReason ? ` (${str(overrideReason)})` : ''}` : '';

  return (
    <span className={`score ${low ? 'low-coverage' : ''}`} title={`Score: ${Math.round(num(score))}/100 · Evidence coverage: ${percent}%${manual}${breakdown}`}>
      <strong>{Math.round(num(score))}</strong>
      <small>
        {percent}% coverage{Number(isOverride) === 1 ? ' · manual' : ''}
      </small>
    </span>
  );
}
