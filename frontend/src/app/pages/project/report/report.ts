import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';

import { ApiService } from '../../../core/api.service';
import { AuthService } from '../../../core/auth.service';
import { errorMessage, label, levelLabel } from '../../../core/labels';
import { MemberReport, ProjectReport, Task } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { BurndownChart } from '../../../shared/burndown-chart';
import { Logo } from '../../../shared/logo';
import { PluralPipe } from '../../../shared/plural.pipe';
import { fmtDate, localIsoDate } from '../../../shared/util';
import { IssueDetails } from './issue-details';
import { MemberReportDoc, MemberReportOptions } from './member-report-doc';

type ReportKind = 'general' | 'individual';

interface SprintGroup {
  name: string;
  tasks: Task[];
  sp: number;
  done: number;
}

/**
 * Printable reports.
 * - General: the project status report (owners only; the API enforces it too).
 * - Individual: one member's report. Owners pick anyone, or everyone (one per printed page);
 *   other members get their own.
 */
@Component({
  selector: 'app-report',
  imports: [FormsModule, BurndownChart, PluralPipe, MemberReportDoc, Logo, IssueDetails],
  templateUrl: './report.html',
  styleUrl: './report.css',
})
export class ReportPage {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  ctx = inject(ProjectContext);
  label = label;
  levelLabel = levelLabel;
  fmtDate = fmtDate;

  kind = signal<ReportKind>('general');
  /** A member's user id, or 'all' (owners) for one report per member. */
  memberChoice = signal<number | 'all' | null>(null);
  memberReports = signal<MemberReport[]>([]);
  memberInclude: MemberReportOptions = {
    attention: true, sprints: true, tasks: true, risks: true, issues: true, resolvedIssues: true, activity: true,
    signoff: true,
  };
  memberSectionOptions: { key: keyof MemberReportOptions; label: string }[] = [
    { key: 'attention', label: 'Needs attention' },
    { key: 'sprints', label: 'Work by sprint' },
    { key: 'tasks', label: 'Task list' },
    { key: 'risks', label: 'Risks owned' },
    { key: 'issues', label: 'Issues owned' },
    { key: 'resolvedIssues', label: 'Resolved issues' },
    { key: 'activity', label: 'Recent activity' },
    { key: 'signoff', label: 'Sign-off lines' },
  ];
  /** Members an owner can report on, by name. */
  people = computed(() => [...this.ctx.members()].sort((a, b) => a.user.name.localeCompare(b.user.name)));

  report = signal<ProjectReport | null>(null);
  error = signal<string | null>(null);
  loading = signal(false);

  summary = '';
  include = {
    attention: true,
    burndown: true,
    milestones: true,
    sprints: true,
    workload: true,
    risks: true,
    issues: true,
    resolvedIssues: true,
    tasks: false,
    team: true,
    signoff: true,
  };
  sectionOptions: { key: keyof ReportPage['include']; label: string }[] = [
    { key: 'attention', label: 'Needs attention' },
    { key: 'burndown', label: 'Burndown' },
    { key: 'milestones', label: 'Milestones' },
    { key: 'sprints', label: 'Sprint progress' },
    { key: 'workload', label: 'Developer workload' },
    { key: 'risks', label: 'Open risks' },
    { key: 'issues', label: 'Issues (details)' },
    { key: 'resolvedIssues', label: 'Resolved issues' },
    { key: 'tasks', label: 'Full task list' },
    { key: 'team', label: 'Team' },
    { key: 'signoff', label: 'Sign-off lines' },
  ];

  blocked = computed(() => (this.report()?.tasks ?? []).filter((t) => t.status === 'blocked'));
  overdue = computed(() => {
    const r = this.report();
    if (!r) return [];
    const today = r.dashboard.today;
    return r.tasks.filter((t) => t.due_date && t.due_date < today && t.status !== 'done');
  });

  taskGroups = computed<SprintGroup[]>(() => {
    const r = this.report();
    if (!r) return [];
    const groups = new Map<string, SprintGroup>();
    for (const t of r.tasks) {
      const name = t.sprint_name ?? 'No sprint';
      const g = groups.get(name) ?? { name, tasks: [], sp: 0, done: 0 };
      g.tasks.push(t);
      g.sp += t.story_points;
      if (t.status === 'done') g.done += t.story_points;
      groups.set(name, g);
    }
    return [...groups.values()];
  });

  private started = false;

  constructor() {
    // Start once the project (and so the viewer's role) and the signed-in user are known:
    // owners open the general report, everyone else their own individual report.
    effect(() => {
      const project = this.ctx.project();
      const me = this.auth.user()?.id ?? null;
      if (!project || me === null || this.started) return;
      this.started = true;
      untracked(() => {
        this.memberChoice.set(me);
        this.kind.set(project.my_role === 'owner' ? 'general' : 'individual');
        this.load();
      });
    });
  }

  setKind(kind: ReportKind): void {
    if (kind === this.kind()) return;
    this.kind.set(kind);
    this.load();
  }

  setMember(choice: number | 'all'): void {
    this.memberChoice.set(choice);
    this.load();
  }

  load(): void {
    if (this.kind() === 'individual') {
      this.loadMembers();
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.api.report(this.ctx.id()).subscribe({
      next: (r) => {
        this.report.set(r);
        this.loading.set(false);
      },
      error: (e) => {
        this.error.set(e.status === 403 ? 'Only project owners can generate the project report.' : errorMessage(e));
        this.loading.set(false);
      },
    });
  }

  private loadMembers(): void {
    const choice = this.memberChoice();
    const ids = choice === 'all' ? this.people().map((m) => m.user.id) : choice !== null ? [choice] : [];
    if (!ids.length) return;
    this.loading.set(true);
    this.error.set(null);
    forkJoin(ids.map((id) => this.api.memberReport(this.ctx.id(), id))).subscribe({
      next: (reports) => {
        this.memberReports.set(reports);
        this.loading.set(false);
      },
      error: (e) => {
        this.memberReports.set([]);
        this.error.set(e.status === 403 ? "Only project owners can generate another member's report." : errorMessage(e));
        this.loading.set(false);
      },
    });
  }

  ready = computed(() => (this.kind() === 'general' ? !!this.report() : this.memberReports().length > 0));

  print(): void {
    const p = this.ctx.project();
    const previous = document.title;
    const date = localIsoDate();
    const project = p?.code || p?.name || 'Project';
    const reports = this.memberReports();
    // Browsers use the document title as the default PDF file name.
    document.title =
      this.kind() === 'general'
        ? `${project} status report ${date}`
        : reports.length === 1
          ? `${project} individual report ${reports[0].member.user.name} ${date}`
          : `${project} individual reports ${date}`;
    window.print();
    document.title = previous;
  }

  sp(row: { by_sprint: Record<string, number> }, sprintId: number): number {
    return row.by_sprint[String(sprintId)] ?? 0;
  }

  generatedAt(iso: string): string {
    const d = new Date(iso);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `${fmtDate(iso.slice(0, 10))}, ${time}`;
  }
}
