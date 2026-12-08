import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { ApiService } from '../../../core/api.service';
import { errorMessage } from '../../../core/labels';
import { Sprint } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { UiService } from '../../../core/ui.service';
import { Icon } from '../../../shared/icon';
import { Modal } from '../../../shared/modal';
import { PluralPipe } from '../../../shared/plural.pipe';
import { cleanPayload, fmtDate, localIsoDate } from '../../../shared/util';

@Component({
  selector: 'app-sprints',
  imports: [FormsModule, RouterLink, Modal, Icon, PluralPipe],
  template: `
    <div class="card">
      <div class="card-head">
        <h2>Sprints</h2>
        @if (ctx.sprints().length) { <span class="faint num">{{ ctx.sprints().length | plural: 'sprint' }}</span> }
        <span class="spacer"></span>
        @if (ctx.canManage()) {
          <button class="btn sm" (click)="generateOpen.set(true)"><app-icon name="sprint" [size]="15" /> Generate weekly sprints</button>
          <button class="btn primary sm" (click)="edit(null)"><app-icon name="plus" [size]="15" /> New sprint</button>
        }
      </div>
      @if (error()) { <div class="alert error">{{ error() }}</div> }

      @if (!ctx.sprints().length) {
        <div class="empty-state">
          <span class="icon-circle"><app-icon name="sprint" [size]="22" /></span>
          <h3>No sprints yet</h3>
          <p>Split the project window into sprints (S0, S1, …) to plan work and see workload per sprint.</p>
          @if (ctx.canManage()) { <button class="btn primary sm" (click)="generateOpen.set(true)">Generate weekly sprints</button> }
        </div>
      } @else {
        @if (timeline(); as tl) {
          <div class="timeline" role="img" [attr.aria-label]="'Sprint timeline from ' + fmtDate(tl.start) + ' to ' + fmtDate(tl.end)">
            <div class="track">
              @for (seg of tl.segments; track seg.id) {
                <div class="seg" [attr.data-state]="seg.state" [style.left.%]="seg.left" [style.width.%]="seg.width"
                     [title]="seg.name + ': ' + seg.progress + '% of SP done'">
                  <i [style.width.%]="seg.progress"></i>
                  <span>{{ seg.name }}</span>
                </div>
              }
              @if (tl.today !== null) { <div class="today" [style.left.%]="tl.today"><span>Today</span></div> }
            </div>
            <div class="tl-ends faint"><span>{{ fmtDate(tl.start) }}</span><span>{{ fmtDate(tl.end) }}</span></div>
          </div>
        }

        <div class="sprint-grid">
          @for (s of ctx.sprints(); track s.id) {
            <article class="sprint" [attr.data-state]="state(s)">
              <div class="row">
                <h3>{{ s.name }}</h3>
                <span [class]="'chip ' + stateChip(s)">{{ stateLabel(s) }}</span>
                <span class="spacer"></span>
                @if (ctx.canManage()) { <button class="btn ghost sm icon-only" (click)="edit(s)" [attr.aria-label]="'Edit ' + s.name" title="Edit"><app-icon name="settings" [size]="15" /></button> }
              </div>
              <div class="faint"><app-icon name="calendar" [size]="12" /> {{ fmtDate(s.start_date, false) }} – {{ fmtDate(s.end_date) }}</div>
              <p class="goal" [class.muted]="!s.goal">{{ s.goal || 'No goal set' }}</p>
              <div class="row"><div class="bar" [class.good]="pct(s) === 100" style="flex: 1"><i [style.width.%]="pct(s)"></i></div><b class="num">{{ pct(s) }}%</b></div>
              <div class="row faint">
                <span class="num">{{ s.task_count | plural: 'task' }} · {{ s.sp_done }}/{{ s.sp_total }} SP</span>
                <span class="spacer"></span>
                <a [routerLink]="['../tasks']" [queryParams]="{ sprint: s.id }">View tasks →</a>
              </div>
            </article>
          }
        </div>
      }
    </div>

    @if (editing(); as e) {
      <app-modal [title]="e.id ? 'Edit sprint' : 'New sprint'" (closed)="editing.set(null)">
        @if (formError()) { <div class="alert error">{{ formError() }}</div> }
        <form (ngSubmit)="save()">
          <div class="form-grid">
            <label class="field"><span>Name *</span><input name="name" required [(ngModel)]="e.name" placeholder="S1" /></label>
            <label class="field"><span>Order</span><input name="order" type="number" min="0" [(ngModel)]="e.order" /></label>
            <label class="field"><span>Start</span><input name="start" type="date" [(ngModel)]="e.start_date" /></label>
            <label class="field"><span>End</span><input name="end" type="date" [(ngModel)]="e.end_date" /></label>
            <label class="field full"><span>Goal</span><textarea name="goal" [(ngModel)]="e.goal"></textarea></label>
          </div>
          <div class="form-actions">
            @if (e.id) { <button type="button" class="btn danger" (click)="remove(e.id)">Delete</button><span class="spacer"></span> }
            <button type="button" class="btn" (click)="editing.set(null)">Cancel</button>
            <button class="btn primary" [disabled]="!e.name">Save</button>
          </div>
        </form>
      </app-modal>
    }

    @if (generateOpen()) {
      <app-modal title="Generate weekly sprints" (closed)="generateOpen.set(false)">
        <p class="muted" style="margin-top: 0">Creates consecutive 7-day sprints named S0, S1, … from the start date until the end date.</p>
        <form (ngSubmit)="generate()">
          <div class="form-grid">
            <label class="field"><span>From</span><input name="gs" type="date" required [(ngModel)]="gen.start" /></label>
            <label class="field"><span>Until</span><input name="ge" type="date" required [(ngModel)]="gen.end" /></label>
            <label class="field"><span>First number</span><input name="gn" type="number" min="0" [(ngModel)]="gen.first" /></label>
            <label class="field"><span>Length (days)</span><input name="gl" type="number" min="1" [(ngModel)]="gen.length" /></label>
          </div>
          <div class="form-actions">
            <button type="button" class="btn" (click)="generateOpen.set(false)">Cancel</button>
            <button class="btn primary" [disabled]="!gen.start || !gen.end || busy()">Generate</button>
          </div>
        </form>
      </app-modal>
    }
  `,
  styles: `
    .timeline { margin: 22px 0 18px; }
    .track { position: relative; height: 34px; background: var(--surface-2); border-radius: 8px; }
    .seg {
      position: absolute; top: 3px; bottom: 3px; border-radius: 5px; overflow: hidden; display: flex; align-items: center;
      background: var(--surface); border: 1px solid var(--border-strong); box-sizing: border-box; margin-left: 1px;
    }
    .seg i { position: absolute; inset: 0 auto 0 0; background: color-mix(in srgb, var(--series-1) 28%, transparent); }
    .seg[data-state='current'] { border: 2px solid var(--accent); }
    .seg[data-state='past'] { opacity: 0.75; }
    .seg span { position: relative; font-size: 11px; font-weight: 650; padding: 0 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .today { position: absolute; top: -6px; bottom: -6px; width: 0; border-left: 2px solid var(--critical); }
    .today span { position: absolute; top: -16px; left: -16px; font-size: 10px; font-weight: 700; color: var(--critical-ink); }
    .tl-ends { display: flex; justify-content: space-between; margin-top: 6px; font-size: 12px; }
    .sprint-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); }
    .sprint { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
    .sprint[data-state='current'] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .sprint[data-state='past'] { background: var(--surface-2); }
    .sprint h3 { font-size: 16px; }
    .sprint app-icon { vertical-align: -2px; }
    .goal { margin: 0; font-size: 13px; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 2.6em; }
  `,
})
export class SprintsPage {
  private today = localIsoDate();

  state(s: Sprint): 'past' | 'current' | 'future' | 'unscheduled' {
    if (!s.start_date || !s.end_date) return 'unscheduled';
    if (this.today < s.start_date) return 'future';
    if (this.today > s.end_date) return 'past';
    return 'current';
  }

  stateLabel(s: Sprint): string {
    const st = this.state(s);
    if (st === 'current') return 'Current';
    if (st === 'past') return this.pct(s) === 100 ? 'Finished' : 'Ended';
    if (st === 'future') {
      const days = Math.round((Date.parse(s.start_date!) - Date.parse(this.today)) / 86400000);
      return days <= 1 ? 'Starts tomorrow' : `Starts in ${days} days`;
    }
    return 'No dates';
  }

  stateChip(s: Sprint): string {
    const st = this.state(s);
    if (st === 'current') return 'in_progress';
    if (st === 'past') return this.pct(s) === 100 ? 'done' : 'blocked';
    return 'plain';
  }

  pct(s: Sprint): number {
    return s.sp_total ? Math.round((s.sp_done * 100) / s.sp_total) : 0;
  }

  /** Sprint segments positioned across the project window (or the sprints' own span). */
  timeline = computed(() => {
    const sprints = this.ctx.sprints().filter((s) => s.start_date && s.end_date);
    if (!sprints.length) return null;
    const p = this.ctx.project();
    const start = p?.start_date ?? sprints.map((s) => s.start_date!).sort()[0];
    const end = p?.end_date ?? p?.release_date ?? sprints.map((s) => s.end_date!).sort().slice(-1)[0];
    const t0 = Date.parse(start);
    const span = Date.parse(end) - t0 + 86400000;
    if (span <= 0) return null;
    const pos = (iso: string) => Math.max(0, Math.min(100, ((Date.parse(iso) - t0) / span) * 100));
    return {
      start, end,
      today: this.today >= start && this.today <= end ? pos(this.today) + 100 * 43200000 / span : null,
      segments: sprints.map((s) => ({
        id: s.id, name: s.name, state: this.state(s), progress: this.pct(s),
        left: pos(s.start_date!),
        width: Math.max(1.5, pos(s.end_date!) + (86400000 / span) * 100 - pos(s.start_date!) - 0.3),
      })),
    };
  });

  private api = inject(ApiService);
  ctx = inject(ProjectContext);
  private ui = inject(UiService);
  fmtDate = fmtDate;

  editing = signal<(Partial<Sprint> & { name: string }) | null>(null);
  error = signal<string | null>(null);
  formError = signal<string | null>(null);
  generateOpen = signal(false);
  busy = signal(false);
  gen = {
    start: this.ctx.project()?.start_date ?? '',
    end: this.ctx.project()?.end_date ?? this.ctx.project()?.release_date ?? '',
    first: 0,
    length: 7,
  };

  edit(s: Sprint | null): void {
    this.formError.set(null);
    const next = this.ctx.sprints().length;
    this.editing.set(s ? { ...s } : { name: `S${next}`, order: next, start_date: null, end_date: null, goal: '' });
  }

  save(): void {
    const e = this.editing();
    if (!e) return;
    const res = this.api.sprints(this.ctx.id());
    const body = cleanPayload({ name: e.name, order: e.order, start_date: e.start_date, end_date: e.end_date, goal: e.goal });
    (e.id ? res.update(e.id, body) : res.create(body)).subscribe({
      next: () => {
        this.editing.set(null);
        this.ctx.reloadSprints();
        this.ui.success(e.id ? 'Sprint saved' : 'Sprint created');
      },
      error: (err) => this.formError.set(errorMessage(err)),
    });
  }

  async remove(id: number): Promise<void> {
    const ok = await this.ui.confirm({ title: 'Delete sprint?', message: 'Its tasks are kept but become unscheduled.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    this.api.sprints(this.ctx.id()).remove(id).subscribe({
      next: () => {
        this.editing.set(null);
        this.ctx.reloadSprints();
      },
      error: (err) => this.formError.set(errorMessage(err)),
    });
  }

  generate(): void {
    const start = new Date(this.gen.start + 'T00:00:00');
    const end = new Date(this.gen.end + 'T00:00:00');
    const len = Math.max(1, Number(this.gen.length) || 7);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const bodies = [];
    let n = Number(this.gen.first) || 0;
    for (let s = new Date(start); s <= end && bodies.length < 52; n++) {
      const e = new Date(s);
      e.setDate(e.getDate() + len - 1);
      bodies.push({ name: `S${n}`, order: n, start_date: iso(s), end_date: iso(e > end ? end : e), goal: '' });
      s = new Date(e);
      s.setDate(s.getDate() + 1);
    }
    if (!bodies.length) return;
    this.busy.set(true);
    const res = this.api.sprints(this.ctx.id());
    let remaining = bodies.length;
    const done = () => {
      if (--remaining === 0) {
        this.busy.set(false);
        this.generateOpen.set(false);
        this.ctx.reloadSprints();
        this.ui.success(`${bodies.length} sprints created`);
      }
    };
    for (const b of bodies) {
      res.create(b).subscribe({ next: done, error: (err) => { this.error.set(errorMessage(err)); done(); } });
    }
  }
}
