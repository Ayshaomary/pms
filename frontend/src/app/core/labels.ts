import { Role } from './models';

export const ROLE_RANK: Record<Role, number> = { viewer: 0, developer: 1, manager: 2, owner: 3 };

export const ROLES: { value: Role; label: string }[] = [
  { value: 'owner', label: 'Owner' },
  { value: 'manager', label: 'Project manager' },
  { value: 'developer', label: 'Developer' },
  { value: 'viewer', label: 'Viewer' },
];

export const TASK_STATUSES = [
  { value: 'not_started', label: 'Not started' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'done', label: 'Done' },
] as const;

export const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
] as const;

export const LEVELS = [
  { value: 1, label: 'Low' },
  { value: 2, label: 'Medium' },
  { value: 3, label: 'High' },
] as const;

export const RISK_STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'monitoring', label: 'Monitoring' },
  { value: 'closed', label: 'Closed' },
] as const;

export const ISSUE_STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
] as const;

export const SEVERITIES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'critical', label: 'Critical' },
] as const;

const ALL: Record<string, string> = {};
for (const list of [ROLES, TASK_STATUSES, PRIORITIES, RISK_STATUSES, ISSUE_STATUSES, SEVERITIES]) {
  for (const item of list) ALL[item.value] = item.label;
}

export function label(value: string | null | undefined): string {
  if (value == null) return '—';
  return ALL[value] ?? value;
}

export function levelLabel(value: number): string {
  return LEVELS.find((l) => l.value === value)?.label ?? String(value);
}

/** Pull a readable message out of a DRF error response. */
export function errorMessage(err: unknown): string {
  const e = err as { error?: unknown; message?: string; status?: number };
  const body = e?.error;
  if (body && typeof body === 'object') {
    const parts: string[] = [];
    for (const [key, val] of Object.entries(body as Record<string, unknown>)) {
      const text = Array.isArray(val) ? val.join(' ') : String(val);
      parts.push(key === 'detail' || key === 'non_field_errors' ? text : `${key.replace(/_/g, ' ')}: ${text}`);
    }
    if (parts.length) return parts.join('\n');
  }
  if (e?.status === 0) return 'Cannot reach the server. Is the Django backend running?';
  return e?.message ?? 'Something went wrong.';
}
