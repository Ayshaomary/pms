import { Component, computed, input } from '@angular/core';

import { label } from '../../../core/labels';
import { Issue, Severity } from '../../../core/models';
import { PluralPipe } from '../../../shared/plural.pipe';
import { fmtDate } from '../../../shared/util';

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];
const DAY_MS = 86_400_000;

/** A timestamp's calendar day in the reader's time zone, as YYYY-MM-DD. */
function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole days from one YYYY-MM-DD date to another. */
function daysBetween(from: string, to: string): number {
  return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS));
}

/**
 * The detailed issue section of the printed reports: a severity breakdown, every open issue with
 * its description, owner, reporter, related task and age, and (optionally) resolved / closed issues
 * with how long they took to resolve. Shares report.css with the reports.
 */
@Component({
  selector: 'app-issue-details',
  imports: [PluralPipe],
  styleUrl: './report.css',
  template: `
    <div class="issue-stats">
      <span><b>{{ open().length }}</b> open</span>
      @for (s of bySeverity(); track s.severity) {
        <span [class.sev-hot]="s.hot && s.count">{{ label(s.severity) }} <b>{{ s.count }}</b></span>
      }
      <span><b>{{ resolvedCount() }}</b> resolved / closed</span>
      @if (avgAge() !== null) { <span>Average age of open issues <b>{{ avgAge() | plural: 'day' }}</b></span> }
      @if (avgFix() !== null) { <span>Average time to resolve <b>{{ avgFix() | plural: 'day' }}</b></span> }
    </div>

    <div class="table-wrap"><table class="issue-table">
      <thead>
        <tr><th>Issue</th><th>Severity</th><th>Status</th>@if (showOwner()) { <th>Owner</th> }<th>Related task</th><th>Logged</th></tr>
      </thead>
      <tbody>
        @if (sortedOpen().length) {
          <tr class="group"><td [attr.colspan]="cols()">Open · {{ sortedOpen().length | plural: 'issue' }}, most severe first</td></tr>
        }
        @for (i of sortedOpen(); track i.id) {
          <tr>
            <td class="issue-main">
              <b>{{ i.title }}</b>
              @if (i.description.trim()) { <p class="issue-desc pre">{{ i.description.trim() }}</p> }
              @else { <p class="issue-desc faint">No description.</p> }
              <span class="issue-by faint">Reported by {{ i.reported_by_detail?.name ?? 'unknown' }}</span>
            </td>
            <td class="nowrap" [class.sev-hot]="hot(i)">{{ label(i.severity) }}</td>
            <td class="nowrap">{{ label(i.status) }}</td>
            @if (showOwner()) { <td>{{ i.owner_detail?.name ?? 'Unassigned' }}</td> }
            <td>{{ i.task_label ?? '—' }}</td>
            <td class="nowrap">
              {{ day(i.created_at) }}<br /><span class="faint">{{ age(i) | plural: 'day' }} open</span>
              @if (day(i.updated_at) !== day(i.created_at)) { <br /><span class="faint">updated {{ day(i.updated_at) }}</span> }
            </td>
          </tr>
        } @empty {
          <tr><td [attr.colspan]="cols()" class="muted">{{ emptyText() }}</td></tr>
        }

        @if (showResolved() && resolved().length) {
          <tr class="group"><td [attr.colspan]="cols()">Resolved / closed · {{ resolved().length | plural: 'issue' }}, most recent first</td></tr>
          @for (i of resolved(); track i.id) {
            <tr>
              <td class="issue-main">
                <b>{{ i.title }}</b>
                @if (i.description.trim()) { <p class="issue-desc pre">{{ i.description.trim() }}</p> }
                <span class="issue-by faint">Reported by {{ i.reported_by_detail?.name ?? 'unknown' }}</span>
              </td>
              <td class="nowrap">{{ label(i.severity) }}</td>
              <td class="nowrap">{{ label(i.status) }}</td>
              @if (showOwner()) { <td>{{ i.owner_detail?.name ?? 'Unassigned' }}</td> }
              <td>{{ i.task_label ?? '—' }}</td>
              <td class="nowrap">
                {{ day(i.created_at) }}
                @if (i.resolved_at) { <br /><span class="faint">resolved {{ day(i.resolved_at) }}, after {{ fixDays(i) | plural: 'day' }}</span> }
              </td>
            </tr>
          }
        }
      </tbody>
    </table></div>
  `,
})
export class IssueDetails {
  open = input.required<Issue[]>();
  resolved = input<Issue[]>([]);
  /** Report date (YYYY-MM-DD) that issue ages are counted to. */
  today = input.required<string>();
  showOwner = input(true);
  showResolved = input(true);
  emptyText = input('No open issues.');

  label = label;

  cols = computed(() => (this.showOwner() ? 6 : 5));

  /** Most severe first, then the oldest. */
  sortedOpen = computed(() =>
    [...this.open()].sort(
      (a, b) =>
        SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.created_at.localeCompare(b.created_at),
    ),
  );

  bySeverity = computed(() =>
    SEVERITIES.map((severity) => ({
      severity,
      hot: severity === 'critical' || severity === 'high',
      count: this.open().filter((i) => i.severity === severity).length,
    })),
  );

  resolvedCount = computed(() => this.resolved().length);

  avgAge = computed(() => {
    const list = this.open();
    return list.length ? Math.round(list.reduce((n, i) => n + this.age(i), 0) / list.length) : null;
  });

  avgFix = computed(() => {
    const list = this.resolved().filter((i) => i.resolved_at);
    return list.length ? Math.round(list.reduce((n, i) => n + this.fixDays(i), 0) / list.length) : null;
  });

  hot(i: Issue): boolean {
    return i.severity === 'critical' || i.severity === 'high';
  }

  day(iso: string): string {
    return fmtDate(localDay(iso));
  }

  age(i: Issue): number {
    return daysBetween(localDay(i.created_at), this.today());
  }

  fixDays(i: Issue): number {
    return i.resolved_at ? daysBetween(localDay(i.created_at), localDay(i.resolved_at)) : 0;
  }
}
