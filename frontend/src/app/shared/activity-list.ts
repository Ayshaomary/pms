import { Component, input } from '@angular/core';

import { label } from '../core/labels';
import { ActivityItem } from '../core/models';
import { initials, timeAgo } from './util';

const FIELD_NAMES: Record<string, string> = {
  percent_done: '% done', story_points: 'SP', due_date: 'due date', start_date: 'start date', is_done: 'done',
};

@Component({
  selector: 'app-activity-list',
  template: `
    <ul class="feed">
      @for (a of items(); track a.id) {
        <li>
          <span class="avatar">{{ initials(a.actor?.name) }}</span>
          <div class="body">
            <div>
              <b>{{ a.actor?.name ?? 'Someone' }}</b>
              {{ a.verb }} {{ a.entity_type }}
              <b>{{ a.entity_label }}</b>
            </div>
            @for (c of changes(a); track c) { <div class="faint change">{{ c }}</div> }
            <div class="faint">{{ timeAgo(a.created_at) }}</div>
          </div>
        </li>
      } @empty {
        <li class="muted">No activity yet.</li>
      }
    </ul>
  `,
  styles: `
    .feed { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
    li { display: flex; gap: 10px; align-items: flex-start; }
    .body { min-width: 0; flex: 1; overflow-wrap: anywhere; }
    .change { font-size: 12px; }
  `,
})
export class ActivityList {
  items = input.required<ActivityItem[]>();
  initials = initials;
  timeAgo = timeAgo;

  changes(a: ActivityItem): string[] {
    const out: string[] = [];
    for (const [field, val] of Object.entries(a.changes ?? {})) {
      const name = FIELD_NAMES[field] ?? field.replace(/_/g, ' ');
      if (Array.isArray(val) && val.length === 2) {
        out.push(`${name}: ${this.fmt(val[0])} → ${this.fmt(val[1])}`);
      } else if (field === 'comment') {
        out.push(`“${String(val)}”`);
      } else {
        out.push(`${name}: ${this.fmt(val)}`);
      }
    }
    return out.slice(0, 4);
  }

  private fmt(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    return label(String(v));
  }
}
