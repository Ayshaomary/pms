import { CdkDrag, CdkDragDrop, CdkDragPlaceholder, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';

import { ApiService } from '../../../core/api.service';
import { AuthService } from '../../../core/auth.service';
import { TASK_STATUSES, errorMessage, label } from '../../../core/labels';
import { ImportResult, Task, TaskStatus } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { UiService } from '../../../core/ui.service';
import { Icon } from '../../../shared/icon';
import { Modal } from '../../../shared/modal';
import { PluralPipe } from '../../../shared/plural.pipe';
import { fmtDate, initials, localIsoDate, pollWhileVisible } from '../../../shared/util';
import { TaskDrawer } from './task-drawer';

type Quick = 'all' | 'mine' | 'current' | 'blocked' | 'overdue' | 'open';
type View = 'list' | 'board';

interface Filters {
  search: string;
  sprint: string;
  assignee: string;
  status: string;
  milestone: string;
  quick: Quick;
}

const EMPTY: Filters = { search: '', sprint: '', assignee: '', status: '', milestone: '', quick: 'all' };
const VIEW_KEY = 'pms-task-view';

@Component({
  selector: 'app-tasks',
  imports: [FormsModule, TaskDrawer, Modal, Icon, CdkDropListGroup, CdkDropList, CdkDrag, CdkDragPlaceholder, PluralPipe],
  templateUrl: './tasks.html',
  styleUrl: './tasks.css',
})
export class TasksPage implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private ui = inject(UiService);
  auth = inject(AuthService);
  ctx = inject(ProjectContext);
  label = label;
  fmtDate = fmtDate;
  initials = initials;
  statuses = TASK_STATUSES;

  private searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');

  all = signal<Task[]>([]);
  loading = signal(true);
  filters = signal<Filters>({ ...EMPTY });
  view = signal<View>(this.readView());

  drawerTask = signal<Task | null>(null);
  drawerOpen = signal(false);
  importOpen = signal(false);
  importFile: File | null = null;
  importResult = signal<ImportResult | null>(null);
  importBusy = signal(false);
  private saving = new Set<number>();
  private stopPoll?: () => void;
  private pendingTaskId: number | null = null;
  private paramSub?: { unsubscribe(): void };
  private today = localIsoDate();

  currentSprintId = computed(() => {
    const s = this.ctx.sprints().find((x) => x.start_date && x.end_date && x.start_date <= this.today && this.today <= x.end_date);
    return s?.id ?? null;
  });

  /** Quick-filter predicates (also used for the counts on the pills). */
  private quickTests: Record<Quick, (t: Task) => boolean> = {
    all: () => true,
    mine: (t) => t.assignee === this.auth.user()?.id,
    current: (t) => t.sprint !== null && t.sprint === this.currentSprintId(),
    blocked: (t) => t.status === 'blocked',
    overdue: (t) => this.isOverdue(t),
    open: (t) => t.status !== 'done',
  };

  quickOptions = computed(() => {
    const list = this.all();
    const opts: { key: Quick; label: string; icon: string }[] = [
      { key: 'all', label: 'All', icon: 'list' },
      { key: 'mine', label: 'My tasks', icon: 'user' },
      { key: 'current', label: 'Current sprint', icon: 'target' },
      { key: 'blocked', label: 'Blocked', icon: 'ban' },
      { key: 'overdue', label: 'Overdue', icon: 'clock' },
      { key: 'open', label: 'Not done', icon: 'flag' },
    ];
    return opts
      .filter((o) => o.key !== 'current' || this.currentSprintId() !== null)
      .map((o) => ({ ...o, count: list.filter(this.quickTests[o.key]).length }));
  });

  tasks = computed(() => {
    const f = this.filters();
    const q = f.search.trim().toLowerCase();
    const me = this.auth.user()?.id;
    return this.all().filter((t) => {
      if (!this.quickTests[f.quick](t)) return false;
      if (q && !`${t.code} ${t.title} ${t.description}`.toLowerCase().includes(q)) return false;
      if (f.sprint && (f.sprint === 'none' ? t.sprint !== null : String(t.sprint) !== f.sprint)) return false;
      if (f.milestone && String(t.milestone) !== f.milestone) return false;
      if (f.status && !f.status.split(',').includes(t.status)) return false;
      if (f.assignee) {
        if (f.assignee === 'me' && t.assignee !== me) return false;
        if (f.assignee === 'none' && t.assignee !== null) return false;
        if (f.assignee !== 'me' && f.assignee !== 'none' && String(t.assignee) !== f.assignee) return false;
      }
      return true;
    });
  });

  columns = computed(() =>
    this.statuses.map((s) => {
      const items = this.tasks().filter((t) => t.status === s.value);
      return { ...s, items, sp: items.reduce((n, t) => n + t.story_points, 0) };
    }),
  );

  totals = computed(() => {
    const list = this.tasks();
    return {
      count: list.length,
      sp: list.reduce((s, t) => s + t.story_points, 0),
      done: list.filter((t) => t.status === 'done').reduce((s, t) => s + t.story_points, 0),
    };
  });

  hasFilters = computed(() => {
    const f = this.filters();
    return !!(f.search || f.sprint || f.assignee || f.status || f.milestone || f.quick !== 'all');
  });

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const quick = q.get('quick') as Quick | null;
    this.filters.set({
      search: q.get('search') ?? '', sprint: q.get('sprint') ?? '', assignee: q.get('assignee') ?? '',
      status: q.get('status') ?? '', milestone: q.get('milestone') ?? '',
      quick: quick && quick in this.quickTests ? quick : 'all',
    });
    // ?task=ID (e.g. from a notification) opens that task. Also works while already on this page.
    this.paramSub = this.route.queryParamMap.subscribe((qp) => {
      const id = Number(qp.get('task'));
      if (id) {
        this.pendingTaskId = id;
        this.openPending();
      }
    });
    this.load();
    // Pick up teammates' edits, but never while the user is mid-edit.
    this.stopPoll = pollWhileVisible(() => {
      if (!this.drawerOpen() && !this.importOpen() && this.saving.size === 0) this.load(false);
    }, 30000);
  }

  ngOnDestroy(): void {
    this.paramSub?.unsubscribe();
    this.stopPoll?.();
  }

  load(showSpinner = true): void {
    if (showSpinner) this.loading.set(true);
    this.api.tasks(this.ctx.id()).list().subscribe({
      next: (t) => {
        this.all.set(t);
        this.loading.set(false);
        this.openPending();
      },
      error: (e) => {
        this.ui.error(errorMessage(e));
        this.loading.set(false);
      },
    });
  }

  private openPending(): void {
    const id = this.pendingTaskId;
    if (!id || this.loading()) return;
    this.pendingTaskId = null;
    const task = this.all().find((t) => t.id === id);
    if (task) this.open(task);
    else this.ui.error('That task no longer exists.');
    this.syncUrl(); // drop ?task= so refresh/back don't reopen it
  }

  // ---- filters -------------------------------------------------------------
  setFilter<K extends keyof Filters>(key: K, value: Filters[K]): void {
    this.filters.update((f) => ({ ...f, [key]: value }));
    this.syncUrl();
  }

  clearFilters(): void {
    this.filters.set({ ...EMPTY });
    this.syncUrl();
  }

  private syncUrl(): void {
    const f = this.filters();
    const queryParams: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(f)) queryParams[k] = v && v !== 'all' ? v : null;
    this.router.navigate([], { queryParams, replaceUrl: true });
  }

  setView(v: View): void {
    this.view.set(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage unavailable */
    }
  }

  private readView(): View {
    try {
      return localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'list';
    } catch {
      return 'list';
    }
  }

  // ---- inline edits --------------------------------------------------------
  patch(task: Task, changes: Partial<Task>, undoLabel?: string): void {
    this.saving.add(task.id);
    const previous = { ...task };
    this.replace({ ...task, ...changes });
    this.api.tasks(this.ctx.id()).update(task.id, changes).subscribe({
      next: (res) => {
        this.saving.delete(task.id);
        this.replace(res);
        if (undoLabel) {
          this.ui.success(undoLabel, {
            label: 'Undo',
            run: () => this.patch(res, { status: previous.status, percent_done: previous.percent_done }),
          });
        }
      },
      error: (e) => {
        this.saving.delete(task.id);
        this.replace(previous);
        this.ui.error(errorMessage(e));
      },
    });
  }

  setStatus(task: Task, status: TaskStatus): void {
    if (status === task.status) return;
    const changes: Partial<Task> = { status };
    if (status === 'not_started') changes.percent_done = 0;
    this.patch(task, changes, `${task.code || task.title}: ${label(status)}`);
  }

  setPercent(task: Task, raw: string | number): void {
    const n = Math.max(0, Math.min(100, Math.round(Number(raw))));
    if (Number.isNaN(n) || n === task.percent_done) return;
    const changes: Partial<Task> = { percent_done: n };
    if (n === 100) changes.status = 'done';
    else if (task.status === 'done') changes.status = 'in_progress';
    else if (n > 0 && task.status === 'not_started') changes.status = 'in_progress';
    this.patch(task, changes, changes.status ? `${task.code || task.title}: ${n}% · ${label(changes.status)}` : undefined);
  }

  setAssignee(task: Task, value: number | null): void {
    this.patch(task, { assignee: value });
  }

  onDrop(event: CdkDragDrop<TaskStatus>): void {
    if (event.previousContainer === event.container) return;
    const task = event.item.data as Task;
    this.setStatus(task, event.container.data);
  }

  private replace(t: Task): void {
    this.all.update((list) => list.map((x) => (x.id === t.id ? { ...x, ...t } : x)));
  }

  isOverdue(t: Task): boolean {
    return !!t.due_date && t.due_date < this.today && t.status !== 'done';
  }

  memberName(id: number | null): string {
    if (id === null) return 'Unassigned';
    return this.ctx.members().find((m) => m.user.id === id)?.user.name ?? 'Unknown';
  }

  // ---- drawer --------------------------------------------------------------
  openNew(): void {
    this.drawerTask.set(null);
    this.drawerOpen.set(true);
  }

  newDefaults() {
    const f = this.filters();
    return {
      sprint: f.sprint && f.sprint !== 'none' ? Number(f.sprint) : f.quick === 'current' ? this.currentSprintId() : null,
      assignee: f.assignee === 'me' || f.quick === 'mine' ? (this.auth.user()?.id ?? null)
        : f.assignee && f.assignee !== 'none' ? Number(f.assignee) : null,
    };
  }

  dragging = false;

  endDrag(): void {
    // The pointer-up that ends a drag also fires a click; ignore it.
    setTimeout(() => (this.dragging = false), 50);
  }

  openCard(t: Task): void {
    if (!this.dragging) this.open(t);
  }

  open(t: Task): void {
    this.drawerTask.set(t);
    this.drawerOpen.set(true);
  }

  onSaved(t: Task): void {
    const created = !this.drawerTask();
    this.drawerOpen.set(false);
    this.ui.success(created ? `Task “${t.title}” created` : 'Task saved');
    this.load(false);
    if (created) this.ctx.reloadProject();
  }

  onDeleted(): void {
    this.drawerOpen.set(false);
    this.ui.success('Task deleted');
    this.load(false);
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
    this.load(false); // comment counts may have changed
  }

  // ---- keyboard shortcuts --------------------------------------------------
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    const el = e.target as HTMLElement;
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable;
    if (typing || e.ctrlKey || e.metaKey || e.altKey || this.drawerOpen() || this.importOpen() || this.ui.confirmState()) return;
    if (e.key === '/') {
      e.preventDefault();
      this.searchBox()?.nativeElement.focus();
    } else if ((e.key === 'n' || e.key === 'N') && this.ctx.canEdit()) {
      e.preventDefault();
      this.openNew();
    }
  }

  // ---- import / export -----------------------------------------------------
  exportUrl(): string {
    return this.api.exportTasksUrl(this.ctx.id());
  }

  onFile(e: Event): void {
    this.importFile = (e.target as HTMLInputElement).files?.[0] ?? null;
  }

  runImport(): void {
    if (!this.importFile) return;
    this.importBusy.set(true);
    this.api.importTasks(this.ctx.id(), this.importFile).subscribe({
      next: (r) => {
        this.importResult.set(r);
        this.importBusy.set(false);
        if (r.created || r.updated) this.ui.success(`Imported: ${r.created} created, ${r.updated} updated`);
        this.ctx.reloadSprints();
        this.ctx.reloadMilestones();
        this.load(false);
      },
      error: (e) => {
        this.importBusy.set(false);
        this.importResult.set({ created: 0, updated: 0, skipped: 0, warnings: [errorMessage(e)] });
      },
    });
  }

  closeImport(): void {
    this.importOpen.set(false);
    this.importResult.set(null);
    this.importFile = null;
  }
}
