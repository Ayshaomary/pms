import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { ApiService } from '../../../core/api.service';
import { errorMessage } from '../../../core/labels';
import { Milestone } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { UiService } from '../../../core/ui.service';
import { Icon } from '../../../shared/icon';
import { Modal } from '../../../shared/modal';
import { PluralPipe } from '../../../shared/plural.pipe';
import { cleanPayload, fmtDate, localIsoDate } from '../../../shared/util';

@Component({
  selector: 'app-milestones',
  imports: [FormsModule, RouterLink, Modal, Icon, PluralPipe],
  template: `
    <div class="card">
      <div class="card-head">
        <h2>Milestones</h2>
        @if (ctx.milestones().length) { <span class="faint num">{{ doneCount() }} of {{ ctx.milestones().length }} done</span> }
        <span class="spacer"></span>
        @if (ctx.canManage()) { <button class="btn primary sm" (click)="edit(null)"><app-icon name="plus" [size]="15" /> New milestone</button> }
      </div>
      @if (error()) { <div class="alert error">{{ error() }}</div> }

      @if (!ctx.milestones().length) {
        <div class="empty-state">
          <span class="icon-circle"><app-icon name="flag" [size]="22" /></span>
          <h3>No milestones yet</h3>
          <p>Milestones mark key deliverables. Link tasks to one (from the task form) and its progress fills in automatically.</p>
          @if (ctx.canManage()) { <button class="btn primary sm" (click)="edit(null)"><app-icon name="plus" [size]="15" /> New milestone</button> }
        </div>
      } @else {
        <ol class="ms-timeline">
          @for (m of sorted(); track m.id) {
            <li [attr.data-state]="state(m)">
              <button class="dot" type="button" [disabled]="!ctx.canManage()" (click)="toggle(m)"
                      [attr.aria-label]="(m.is_done ? 'Reopen ' : 'Mark done: ') + m.name"
                      [title]="ctx.canManage() ? (m.is_done ? 'Reopen' : 'Mark done') : ''">
                @if (m.is_done) { <app-icon name="check" [size]="14" [stroke]="3" /> }
              </button>
              <div class="ms-card">
                <div class="row wrap">
                  <a class="ms-name" [routerLink]="['../tasks']" [queryParams]="{ milestone: m.id }">{{ m.name }}</a>
                  @if (state(m) === 'next') { <span class="chip in_progress">Next up</span> }
                  <span class="spacer"></span>
                  <span class="due" [class.overdue]="state(m) === 'overdue'">
                    <app-icon [name]="state(m) === 'overdue' ? 'clock' : 'calendar'" [size]="12" />
                    {{ fmtDate(m.due_date) }} · {{ dueLabel(m) }}
                  </span>
                  @if (ctx.canManage()) { <button class="btn ghost sm icon-only" (click)="edit(m)" [attr.aria-label]="'Edit ' + m.name" title="Edit"><app-icon name="settings" [size]="15" /></button> }
                </div>
                @if (m.description) { <p class="muted desc">{{ m.description }}</p> }
                <div class="row">
                  <div class="bar" [class.good]="m.is_done" style="flex: 1"><i [style.width.%]="pct(m)"></i></div>
                  <span class="faint num nowrap">{{ m.sp_done }}/{{ m.sp_total }} SP · {{ m.task_count | plural: 'task' }}</span>
                </div>
                @if (m.sprint_name) { <span class="faint">Sprint {{ m.sprint_name }}</span> }
              </div>
            </li>
          }
        </ol>
      }
    </div>

    @if (editing(); as e) {
      <app-modal [title]="e.id ? 'Edit milestone' : 'New milestone'" (closed)="editing.set(null)">
        @if (formError()) { <div class="alert error">{{ formError() }}</div> }
        <form (ngSubmit)="save()">
          <div class="form-grid">
            <label class="field full"><span>Name *</span><input name="name" required [(ngModel)]="e.name" placeholder="Profile core done (FR-2.1–2.4 demo)" /></label>
            <label class="field"><span>Due date</span><input name="due" type="date" [(ngModel)]="e.due_date" /></label>
            <label class="field">
              <span>Sprint</span>
              <select name="sprint" [(ngModel)]="e.sprint">
                <option [ngValue]="null">— None —</option>
                @for (s of ctx.sprints(); track s.id) { <option [ngValue]="s.id">{{ s.name }}</option> }
              </select>
            </label>
            <label class="field"><span>Order</span><input name="order" type="number" min="0" [(ngModel)]="e.order" /></label>
            <label class="field row" style="flex-direction: row; align-items: center; gap: 8px; margin-top: 20px">
              <input name="done" type="checkbox" [(ngModel)]="e.is_done" /> <span>Completed</span>
            </label>
            <label class="field full"><span>Description</span><textarea name="desc" [(ngModel)]="e.description"></textarea></label>
          </div>
          <div class="form-actions">
            @if (e.id) { <button type="button" class="btn danger" (click)="remove(e.id)">Delete</button><span class="spacer"></span> }
            <button type="button" class="btn" (click)="editing.set(null)">Cancel</button>
            <button class="btn primary" [disabled]="!e.name">Save</button>
          </div>
        </form>
      </app-modal>
    }
  `,
  styles: `
    .ms-timeline { list-style: none; margin: 0; padding: 0; position: relative; }
    .ms-timeline::before { content: ''; position: absolute; left: 13px; top: 8px; bottom: 8px; width: 2px; background: var(--border); }
    .ms-timeline li { position: relative; display: flex; gap: 14px; padding-bottom: 14px; }
    .dot {
      position: relative; z-index: 1; flex: none; width: 28px; height: 28px; border-radius: 50%; margin-top: 10px;
      border: 2px solid var(--border-strong); background: var(--surface); color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .dot:disabled { cursor: default; }
    .dot:not(:disabled):hover { border-color: var(--good); }
    li[data-state='done'] .dot { background: var(--good); border-color: var(--good); }
    li[data-state='next'] .dot { border-color: var(--accent); box-shadow: 0 0 0 4px var(--accent-soft); }
    li[data-state='overdue'] .dot { border-color: var(--critical); }
    .ms-card { flex: 1; min-width: 0; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
    li[data-state='next'] .ms-card { border-color: var(--accent); }
    li[data-state='done'] .ms-card { background: var(--surface-2); }
    li[data-state='done'] .ms-name { color: var(--text-2); text-decoration: line-through; }
    .ms-name { font-weight: 650; color: var(--text); font-size: 15px; }
    .due { font-size: 12px; color: var(--text-2); display: inline-flex; align-items: center; gap: 4px; }
    .due.overdue { color: var(--critical-ink); font-weight: 600; }
    .desc { margin: 0; font-size: 13px; }
  `,
})
export class MilestonesPage {
  private api = inject(ApiService);
  ctx = inject(ProjectContext);
  private ui = inject(UiService);
  fmtDate = fmtDate;
  today = localIsoDate();

  editing = signal<(Partial<Milestone> & { name: string }) | null>(null);
  error = signal<string | null>(null);
  formError = signal<string | null>(null);

  doneCount = computed(() => this.ctx.milestones().filter((m) => m.is_done).length);

  /** Open milestones by due date first, then completed ones. */
  sorted = computed(() =>
    [...this.ctx.milestones()].sort((a, b) =>
      Number(a.is_done) - Number(b.is_done) ||
      (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.order - b.order),
  );

  private nextId = computed(() => this.sorted().find((m) => !m.is_done)?.id ?? null);

  state(m: Milestone): 'done' | 'overdue' | 'next' | 'upcoming' {
    if (m.is_done) return 'done';
    if (this.isOverdue(m)) return 'overdue';
    return m.id === this.nextId() ? 'next' : 'upcoming';
  }

  dueLabel(m: Milestone): string {
    if (m.is_done) return 'done';
    if (!m.due_date) return 'no due date';
    const days = Math.round((Date.parse(m.due_date) - Date.parse(this.today)) / 86400000);
    if (days === 0) return 'due today';
    if (days < 0) return `${-days} day${days === -1 ? '' : 's'} overdue`;
    return `in ${days} day${days === 1 ? '' : 's'}`;
  }

  pct(m: Milestone): number {
    return m.sp_total ? (m.sp_done * 100) / m.sp_total : m.is_done ? 100 : 0;
  }

  isOverdue(m: Milestone): boolean {
    return !!m.due_date && m.due_date < this.today && !m.is_done;
  }

  edit(m: Milestone | null): void {
    this.formError.set(null);
    this.editing.set(m ? { ...m } : { name: '', description: '', due_date: null, sprint: null, is_done: false, order: this.ctx.milestones().length });
  }

  toggle(m: Milestone): void {
    this.api.milestones(this.ctx.id()).update(m.id, { is_done: !m.is_done }).subscribe({
      next: () => {
        this.ctx.reloadMilestones();
        this.ui.success(m.is_done ? `Reopened “${m.name}”` : `“${m.name}” marked done`);
      },
      error: (e) => this.ui.error(errorMessage(e)),
    });
  }

  save(): void {
    const e = this.editing();
    if (!e) return;
    const res = this.api.milestones(this.ctx.id());
    const body = cleanPayload({
      name: e.name, description: e.description, due_date: e.due_date, sprint: e.sprint, is_done: e.is_done, order: e.order,
    });
    (e.id ? res.update(e.id, body) : res.create(body)).subscribe({
      next: () => {
        this.editing.set(null);
        this.ctx.reloadMilestones();
        this.ui.success(e.id ? 'Milestone saved' : 'Milestone created');
      },
      error: (err) => this.formError.set(errorMessage(err)),
    });
  }

  async remove(id: number): Promise<void> {
    const ok = await this.ui.confirm({ title: 'Delete milestone?', message: 'Linked tasks are kept, but lose their milestone.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    this.api.milestones(this.ctx.id()).remove(id).subscribe({
      next: () => {
        this.editing.set(null);
        this.ctx.reloadMilestones();
      },
      error: (err) => this.formError.set(errorMessage(err)),
    });
  }
}
