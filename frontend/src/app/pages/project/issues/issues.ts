import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { ApiService } from '../../../core/api.service';
import { ISSUE_STATUSES, SEVERITIES, errorMessage, label } from '../../../core/labels';
import { Issue, IssueStatus, Severity, Task } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { UiService } from '../../../core/ui.service';
import { Icon } from '../../../shared/icon';
import { Modal } from '../../../shared/modal';
import { cleanPayload, initials, timeAgo } from '../../../shared/util';

type StatusFilter = 'active' | IssueStatus | 'all';
const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

@Component({
  selector: 'app-issues',
  imports: [FormsModule, Modal, Icon],
  templateUrl: './issues.html',
  styleUrl: './issues.css',
})
export class IssuesPage implements OnInit {
  private api = inject(ApiService);
  ctx = inject(ProjectContext);
  private ui = inject(UiService);
  label = label;
  initials = initials;
  timeAgo = timeAgo;
  severities = SEVERITIES;
  statuses = ISSUE_STATUSES;

  all = signal<Issue[]>([]);
  tasks = signal<Task[]>([]);
  loading = signal(true);
  status = signal<StatusFilter>('active');
  severity = signal<'' | Severity>('');
  editing = signal<(Partial<Issue> & { title: string }) | null>(null);
  formError = signal<string | null>(null);

  private active = (i: Issue) => i.status === 'open' || i.status === 'in_progress';

  pills = computed(() => {
    const list = this.all();
    const by = (s: IssueStatus) => list.filter((i) => i.status === s).length;
    return [
      { key: 'active' as StatusFilter, label: 'Active', count: list.filter(this.active).length },
      { key: 'open' as StatusFilter, label: 'Open', count: by('open') },
      { key: 'in_progress' as StatusFilter, label: 'In progress', count: by('in_progress') },
      { key: 'resolved' as StatusFilter, label: 'Resolved', count: by('resolved') },
      { key: 'closed' as StatusFilter, label: 'Closed', count: by('closed') },
      { key: 'all' as StatusFilter, label: 'All', count: list.length },
    ];
  });

  criticalCount = computed(() => this.all().filter((i) => this.active(i) && i.severity === 'critical').length);

  issues = computed(() => {
    const s = this.status();
    const sev = this.severity();
    return this.all()
      .filter((i) => (s === 'all' ? true : s === 'active' ? this.active(i) : i.status === s))
      .filter((i) => !sev || i.severity === sev)
      .sort((a, b) =>
        Number(this.active(b)) - Number(this.active(a)) ||
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        b.created_at.localeCompare(a.created_at));
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.api.issues(this.ctx.id()).list().subscribe({
      next: (i) => {
        this.all.set(i);
        this.loading.set(false);
      },
      error: (e) => {
        this.ui.error(errorMessage(e));
        this.loading.set(false);
      },
    });
  }

  edit(i: Issue | null): void {
    this.formError.set(null);
    if (!this.tasks().length) this.api.tasks(this.ctx.id()).list().subscribe((t) => this.tasks.set(t));
    this.editing.set(i ? { ...i } : { title: '', description: '', severity: 'medium', status: 'open', owner: null, task: null });
  }

  /** One-click status change from the list (developers and up). */
  quickStatus(i: Issue, status: IssueStatus): void {
    if (status === i.status) return;
    const previous = i.status;
    this.all.update((list) => list.map((x) => (x.id === i.id ? { ...x, status } : x)));
    this.api.issues(this.ctx.id()).update(i.id, { status }).subscribe({
      next: () => {
        this.ui.success(`“${i.title}”: ${label(status)}`, {
          label: 'Undo',
          run: () => this.api.issues(this.ctx.id()).update(i.id, { status: previous }).subscribe(() => this.load()),
        });
        this.load();
      },
      error: (e) => {
        this.ui.error(errorMessage(e));
        this.load();
      },
    });
  }

  save(): void {
    const e = this.editing();
    if (!e) return;
    const res = this.api.issues(this.ctx.id());
    const body = cleanPayload({
      title: e.title, description: e.description, severity: e.severity, status: e.status, owner: e.owner, task: e.task,
    });
    (e.id ? res.update(e.id, body) : res.create(body)).subscribe({
      next: () => {
        this.editing.set(null);
        this.load();
        this.ui.success(e.id ? 'Issue saved' : 'Issue logged');
      },
      error: (err) => this.formError.set(errorMessage(err)),
    });
  }

  async remove(id: number): Promise<void> {
    const ok = await this.ui.confirm({ title: 'Delete issue?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    this.api.issues(this.ctx.id()).remove(id).subscribe({
      next: () => {
        this.editing.set(null);
        this.load();
        this.ui.success('Issue deleted');
      },
      error: (err) => this.formError.set(errorMessage(err)),
    });
  }
}
