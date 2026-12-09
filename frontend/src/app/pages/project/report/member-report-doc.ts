import { Component, computed, input } from '@angular/core';

import { label, levelLabel } from '../../../core/labels';
import { MemberReport } from '../../../core/models';
import { Logo } from '../../../shared/logo';
import { PluralPipe } from '../../../shared/plural.pipe';
import { fmtDate, timeAgo } from '../../../shared/util';
import { IssueDetails } from './issue-details';

export interface MemberReportOptions {
  attention: boolean;
  sprints: boolean;
  tasks: boolean;
  risks: boolean;
  issues: boolean;
  resolvedIssues: boolean;
  activity: boolean;
  signoff: boolean;
}

/** One member's printable individual report. Shares report.css with the general report. */
@Component({
  selector: 'app-member-report-doc',
  imports: [PluralPipe, Logo, IssueDetails],
  templateUrl: './member-report-doc.html',
  styleUrl: './report.css',
})
export class MemberReportDoc {
  report = input.required<MemberReport>();
  include = input.required<MemberReportOptions>();
  notes = input('');

  label = label;
  levelLabel = levelLabel;
  fmtDate = fmtDate;
  timeAgo = timeAgo;

  name = computed(() => this.report().member.user.name);

  blocked = computed(() => this.report().tasks.filter((t) => t.status === 'blocked'));
  overdue = computed(() => {
    const today = this.report().summary.today;
    return this.report().tasks.filter(
      (t) => t.status !== 'blocked' && t.status !== 'done' && !!t.due_date && t.due_date < today,
    );
  });

  /** Open work first (by due date), then finished work. */
  openTasks = computed(() => this.report().tasks.filter((t) => t.status !== 'done'));
  doneTasks = computed(() => this.report().tasks.filter((t) => t.status === 'done'));

  onTime = computed(() => {
    const s = this.report().summary;
    return s.done_with_due_date ? Math.round((s.done_on_time * 100) / s.done_with_due_date) : null;
  });

  generatedAt(iso: string): string {
    const d = new Date(iso);
    return `${fmtDate(iso.slice(0, 10))}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
}
