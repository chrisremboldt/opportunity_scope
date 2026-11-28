export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function workspaceDate(value: unknown, timeZone: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  const zone = typeof timeZone === 'string' && isTimeZone(timeZone) ? timeZone : undefined;
  const parts = new Intl.DateTimeFormat('en', { ...options, timeZone: zone }).formatToParts(date);
  const get = (type: 'year' | 'month' | 'day') => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
