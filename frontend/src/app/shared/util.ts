export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-12-30' -> '30 Dec 2026' (matches the tracker's date style). */
export function fmtDate(iso: string | null | undefined, withYear = true): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS[m - 1]}${withYear ? ' ' + y : ''}`;
}

/**
 * Today (plus `offsetDays`) as YYYY-MM-DD in the user's local time zone.
 * Don't use `new Date().toISOString()` for this: that's the UTC date, which is
 * yesterday for the first hours of the day east of Greenwich (e.g. 00:00–03:00 in Dar es Salaam).
 */
export function localIsoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 1 → "1 task", 3 → "3 tasks". Pass `many` for irregular plurals. */
export function plural(n: number | null | undefined, one: string, many = one + 's'): string {
  const count = n ?? 0;
  return `${count} ${count === 1 ? one : many}`;
}

export function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} d ago`;
  return fmtDate(iso);
}

/** Strip empty strings to null so Django date/FK fields accept them. */
export function cleanPayload<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = v === '' ? null : v;
  return out as T;
}

/** Run fn every `ms` while the tab is visible. Returns a stop function. */
export function pollWhileVisible(fn: () => void, ms: number): () => void {
  const id = setInterval(() => {
    if (document.visibilityState === 'visible') fn();
  }, ms);
  const onVisible = () => document.visibilityState === 'visible' && fn();
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
