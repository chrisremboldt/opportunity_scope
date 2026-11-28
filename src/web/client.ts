export type Row = Record<string, unknown>;
export const str = (value: unknown, fallback = ''): string => value == null ? fallback : String(value);
export const num = (value: unknown, fallback = 0): number => typeof value === 'number' ? value : Number(value) || fallback;
export const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((item): item is Row => !!item && typeof item === 'object') : [];
export const obj = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
export const money = (value: unknown) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(num(value));
export async function api(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`/api${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  if (!response.ok) { let detail = response.statusText; try { const data = obj(await response.json()); detail = str(data.error, detail); } catch { /* use status */ } throw new Error(detail); }
  return response.json();
}
export const post = (path: string, body: unknown) => api(path, { method: 'POST', body: JSON.stringify(body) });
