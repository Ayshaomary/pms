import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';

import { ApiService } from '../../../core/api.service';
import { TASK_STATUSES, errorMessage, label } from '../../../core/labels';
import { ActivityItem, Dashboard, Task, TaskStatus } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { UiService } from '../../../core/ui.service';
import { Icon } from '../../../shared/icon';
import { ActivityList } from '../../../shared/activity-list';
import { BurndownChart } from '../../../shared/burndown-chart';
import { PluralPipe } from '../../../shared/plural.pipe';
import { fmtDate, pollWhileVisible, timeAgo } from '../../../shared/util';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, FormsModule, BurndownChart, ActivityList, Icon, PluralPipe],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class DashboardPage implements OnInit, OnDestroy {
  private api = inject(ApiService);
  ctx = inject(ProjectContext);
  private ui = inject(UiService);
  statuses = TASK_STATUSES;
  fmtDate = fmtDate;
  timeAgo = timeAgo;

  data = signal<Dashboard | null>(null);
  activity = signal<ActivityItem[]>([]);
  myTasks = signal<Task[]>([]);
  mySp = computed(() => this.myTasks().reduce((n, t) => n + t.story_points, 0));
  updatedAt = signal<string | null>(null);
  showBurnTable = signal(false);
  private stopPoll?: () => void;

  /** Max SP in any single workload cell — scales the cell tint. */
  cellMax = computed(() => {
    const d = this.data();
    if (!d) return 1;
    let m = 1;
    for (const r of d.workload.rows) for (const v of Object.values(r.by_sprint)) m = Math.max(m, v);
    return m;
  });

  ngOnInit(): void {
    this.load();
    this.stopPoll = pollWhileVisible(() => this.load(), 20000);
  }

  ngOnDestroy(): void {
    this.stopPoll?.();
  }

  load(): void {
    const id = this.ctx.id();
    forkJoin({
      d: this.api.dashboard(id),
      a: this.api.activity(id, 12),
      mine: this.api.tasks(id).list({ assignee: 'me', status: 'not_started,in_progress,blocked' }),
    }).subscribe(({ d, a, mine }) => {
      this.data.set(d);
      this.activity.set(a);
      // Blocked first, then nearest due date.
      const rank = (t: Task) => (t.status === 'blocked' ? 0 : 1);
      this.myTasks.set([...mine].sort((x, y) => rank(x) - rank(y) || (x.due_date ?? '9999').localeCompare(y.due_date ?? '9999')));
      this.updatedAt.set(new Date().toISOString());
    });
  }

  isOverdue(t: Task): boolean {
    const today = this.data()?.today ?? '';
    return !!t.due_date && t.due_date < today;
  }

  setMyStatus(t: Task, status: TaskStatus): void {
    const previous = t.status;
    const changes: Partial<Task> = { status, ...(status === 'not_started' ? { percent_done: 0 } : {}) };
    this.api.tasks(this.ctx.id()).update(t.id, changes).subscribe({
      next: () => {
        this.ui.success(`${t.code || t.title}: ${label(status)}`, {
          label: 'Undo',
          run: () => this.api.tasks(this.ctx.id()).update(t.id, { status: previous }).subscribe(() => this.load()),
        });
        this.load();
      },
      error: (e) => {
        this.ui.error(errorMessage(e));
        this.load();
      },
    });
  }

  statusSegments(d: Dashboard) {
    const lp = d.live_progress;
    return [
      { key: 'done', label: 'Done', count: lp.tasks_done },
      { key: 'in_progress', label: 'In progress', count: lp.tasks_in_progress },
      { key: 'blocked', label: 'Blocked', count: lp.tasks_blocked },
      { key: 'not_started', label: 'Not started', count: lp.tasks_not_started },
    ];
  }

  statusSummary(d: Dashboard): string {
    return 'Tasks by status: ' + this.statusSegments(d).map((s) => `${s.label} ${s.count}`).join(', ');
  }

  daysUntil(from: string, to: string): number {
    return Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  }

  cellLevel(v: number): number {
    if (!v) return 0;
    return Math.min(4, Math.ceil((v / this.cellMax()) * 4));
  }

  sp(row: { by_sprint: Record<string, number> }, sprintId: number): number {
    return row.by_sprint[String(sprintId)] ?? 0;
  }

  colTotal(sprintId: number): number {
    return this.data()?.workload.totals.by_sprint[String(sprintId)] ?? 0;
  }
}
