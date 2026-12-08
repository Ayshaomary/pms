import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { ApiService } from '../../../core/api.service';
import { AuthService } from '../../../core/auth.service';
import { PRIORITIES, TASK_STATUSES, errorMessage } from '../../../core/labels';
import { Comment, Task } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { UiService } from '../../../core/ui.service';
import { Modal } from '../../../shared/modal';
import { cleanPayload, initials, timeAgo } from '../../../shared/util';

type Draft = Pick<Task, 'code' | 'title' | 'description' | 'sprint' | 'milestone' | 'assignee' | 'story_points' |
  'status' | 'percent_done' | 'priority' | 'start_date' | 'due_date'>;

@Component({
  selector: 'app-task-drawer',
  imports: [FormsModule, Modal],
  template: `
    <app-modal [title]="task() ? (task()!.code ? task()!.code + ' · ' : '') + 'Task' : 'New task'" [drawer]="true" (closed)="closed.emit()">
      @if (error()) { <div class="alert error">{{ error() }}</div> }
      <form (ngSubmit)="save()">
        <fieldset [disabled]="!ctx.canEdit()">
          <div class="form-grid">
            <label class="field"><span>Code</span><input name="code" placeholder="FR-2.1" [(ngModel)]="d.code" /></label>
            <label class="field"><span>Story points</span><input name="sp" type="number" min="0" [(ngModel)]="d.story_points" /></label>
            <label class="field full"><span>Title *</span><input name="title" required [(ngModel)]="d.title" /></label>
            <label class="field">
              <span>Sprint</span>
              <select name="sprint" [(ngModel)]="d.sprint">
                <option [ngValue]="null">— None —</option>
                @for (s of ctx.sprints(); track s.id) { <option [ngValue]="s.id">{{ s.name }}</option> }
              </select>
            </label>
            <label class="field">
              <span>Owner</span>
              <select name="assignee" [(ngModel)]="d.assignee" [disabled]="!ctx.canAssign()">
                <option [ngValue]="null">— Unassigned —</option>
                @for (m of ctx.members(); track m.id) { <option [ngValue]="m.user.id">{{ m.user.name }}</option> }
              </select>
              @if (ctx.canEdit() && !ctx.canAssign()) { <small class="faint">Only the project owner assigns tasks.</small> }
            </label>
            <label class="field">
              <span>Status</span>
              <select name="status" [(ngModel)]="d.status" (ngModelChange)="onStatus($event)">
                @for (s of statuses; track s.value) { <option [value]="s.value">{{ s.label }}</option> }
              </select>
            </label>
            <label class="field">
              <span>% Done</span>
              <input name="pct" type="number" min="0" max="100" [(ngModel)]="d.percent_done" />
            </label>
            <label class="field">
              <span>Priority</span>
              <select name="priority" [(ngModel)]="d.priority">
                @for (p of priorities; track p.value) { <option [value]="p.value">{{ p.label }}</option> }
              </select>
            </label>
            <label class="field">
              <span>Milestone</span>
              <select name="milestone" [(ngModel)]="d.milestone">
                <option [ngValue]="null">— None —</option>
                @for (m of ctx.milestones(); track m.id) { <option [ngValue]="m.id">{{ m.name }}</option> }
              </select>
            </label>
            <label class="field"><span>Start</span><input name="start" type="date" [(ngModel)]="d.start_date" /></label>
            <label class="field"><span>Due</span><input name="due" type="date" [(ngModel)]="d.due_date" /></label>
            <label class="field full"><span>Description</span><textarea name="desc" [(ngModel)]="d.description"></textarea></label>
          </div>
        </fieldset>
        <div class="form-actions">
          @if (task() && ctx.canManage()) {
            <button type="button" class="btn danger" (click)="remove()">Delete</button>
            <span class="spacer"></span>
          }
          <button type="button" class="btn" (click)="closed.emit()">Close</button>
          @if (ctx.canEdit()) {
            <button class="btn primary" [disabled]="busy() || !d.title">{{ task() ? 'Save changes' : 'Create task' }}</button>
          }
        </div>
      </form>

      @if (task(); as t) {
        <hr />
        <h3>Discussion</h3>
        <ul class="comments">
          @for (c of comments(); track c.id) {
            <li>
              <span class="avatar">{{ initials(c.author_detail?.name) }}</span>
              <div class="c-body">
                <div class="row"><b>{{ c.author_detail?.name ?? 'Deleted user' }}</b><span class="faint">{{ timeAgo(c.created_at) }}</span>
                  <span class="spacer"></span>
                  @if (c.author_detail?.id === auth.user()?.id || ctx.canManage()) {
                    <button class="btn ghost sm" type="button" (click)="deleteComment(c)">Delete</button>
                  }
                </div>
                <div class="pre">@for (part of parts(c.body); track $index) {@if (part.mention) {<span class="mention" [class.me]="part.me">{{ part.text }}</span>} @else {<ng-container>{{ part.text }}</ng-container>}}</div>
              </div>
            </li>
          } @empty {
            <li class="muted">No comments yet. Ask a question or post an update.</li>
          }
        </ul>
        <form class="stack" (ngSubmit)="addComment(t)">
          <div class="composer">
            <textarea #commentBox name="comment" placeholder="Write a comment… type @ to mention someone" [(ngModel)]="newComment"
                      (input)="onCommentInput(commentBox)" (click)="onCommentInput(commentBox)"
                      (keydown)="onCommentKey($event, commentBox, t)" (blur)="closeMentionsSoon()"
                      role="combobox" [attr.aria-expanded]="suggestions().length > 0" aria-autocomplete="list"></textarea>
            @if (suggestions().length) {
              <ul class="mentions" role="listbox" aria-label="Mention a teammate">
                @for (m of suggestions(); track m.id; let i = $index) {
                  <li role="option" [attr.aria-selected]="i === activeMention()" [class.active]="i === activeMention()"
                      (mousedown)="$event.preventDefault(); pick(m.user.username, commentBox)">
                    <span class="avatar">{{ initials(m.user.name) }}</span>
                    <span><b>{{ m.user.name }}</b> <span class="faint">&#64;{{ m.user.username }}</span></span>
                  </li>
                }
              </ul>
            }
          </div>
          <div class="row">
            <span class="faint hint">&#64; to mention · Ctrl+Enter to post</span>
            <span class="spacer"></span>
            <button class="btn primary sm" [disabled]="!newComment.trim()">Post comment</button>
          </div>
        </form>
      }
    </app-modal>
  `,
  styles: `
    fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
    hr { border: 0; border-top: 1px solid var(--border); margin: 20px 0 14px; }
    h3 { margin-bottom: 10px; }
    .comments { list-style: none; padding: 0; margin: 0 0 12px; display: flex; flex-direction: column; gap: 12px; }
    .comments li { display: flex; gap: 10px; }
    .mention { color: var(--accent-ink); background: var(--accent-soft); border-radius: 4px; padding: 0 3px; font-weight: 600; }
    .mention.me { background: color-mix(in srgb, var(--warning) 30%, transparent); color: var(--text); }
    .composer { position: relative; }
    .mentions {
      position: absolute; left: 0; right: 0; bottom: calc(100% + 4px); z-index: 5; /* above: the composer sits at the panel bottom */ list-style: none; margin: 0; padding: 4px;
      background: var(--surface); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 10px 30px rgb(0 0 0 / 0.18);
    }
    .mentions li { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
    .mentions li.active, .mentions li:hover { background: var(--accent-soft); }
    .hint { font-size: 12px; }
    .c-body { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  `,
})
export class TaskDrawer implements OnInit {
  private api = inject(ApiService);
  ctx = inject(ProjectContext);
  private ui = inject(UiService);
  auth = inject(AuthService);
  initials = initials;
  timeAgo = timeAgo;
  statuses = TASK_STATUSES;
  priorities = PRIORITIES;

  task = input<Task | null>(null);
  defaults = input<Partial<Draft>>({});
  saved = output<Task>();
  deleted = output<number>();
  closed = output<void>();

  d!: Draft;
  busy = signal(false);
  error = signal<string | null>(null);
  comments = signal<Comment[]>([]);
  newComment = '';

  // ---- @mention autocomplete ----
  mentionQuery = signal<string | null>(null);
  activeMention = signal(0);
  private mentionStart = 0;
  suggestions = computed(() => {
    const q = this.mentionQuery();
    if (q === null) return [];
    const me = this.auth.user()?.id;
    return this.ctx.members()
      .filter((m) => m.user.id !== me)
      .filter((m) => !q || m.user.username.toLowerCase().includes(q) || m.user.name.toLowerCase().includes(q))
      .slice(0, 6);
  });

  ngOnInit(): void {
    const t = this.task();
    this.d = {
      code: t?.code ?? '', title: t?.title ?? '', description: t?.description ?? '',
      sprint: t?.sprint ?? null, milestone: t?.milestone ?? null, assignee: t?.assignee ?? null,
      story_points: t?.story_points ?? 0, status: t?.status ?? 'not_started', percent_done: t?.percent_done ?? 0,
      priority: t?.priority ?? 'medium', start_date: t?.start_date ?? null, due_date: t?.due_date ?? null,
      ...(t ? {} : this.defaults()),
    };
    if (!t && !this.ctx.canAssign()) this.d.assignee = null; // e.g. the "Mine" filter's default
    if (t) this.loadComments(t.id);
  }

  onStatus(status: string): void {
    if (status === 'done') this.d.percent_done = 100;
    else if (this.d.percent_done === 100) this.d.percent_done = 90;
  }

  save(): void {
    this.busy.set(true);
    this.error.set(null);
    const tasks = this.api.tasks(this.ctx.id());
    const body: Partial<Draft> = cleanPayload({ ...this.d });
    if (!this.ctx.canAssign()) delete body.assignee; // only the owner assigns; keep the task's current owner
    const t = this.task();
    (t ? tasks.update(t.id, body) : tasks.create(body)).subscribe({
      next: (res) => {
        this.busy.set(false);
        this.saved.emit(res);
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(errorMessage(e));
      },
    });
  }

  async remove(): Promise<void> {
    const t = this.task();
    if (!t) return;
    const ok = await this.ui.confirm({ title: 'Delete task?', message: `“${t.title}” and its comments will be permanently deleted.`, confirmLabel: 'Delete task', danger: true });
    if (!ok) return;
    this.api.tasks(this.ctx.id()).remove(t.id).subscribe({
      next: () => this.deleted.emit(t.id),
      error: (e) => this.error.set(errorMessage(e)),
    });
  }

  loadComments(taskId: number): void {
    this.api.comments(this.ctx.id()).list({ task: taskId }).subscribe((c) => this.comments.set(c));
  }

  onCommentInput(el: HTMLTextAreaElement): void {
    const caret = el.selectionStart ?? el.value.length;
    const m = /(?:^|\s)@([\w.+-]*)$/.exec(el.value.slice(0, caret));
    if (m) {
      this.mentionStart = caret - m[1].length - 1;
      this.mentionQuery.set(m[1].toLowerCase());
      this.activeMention.set(0);
    } else {
      this.mentionQuery.set(null);
    }
  }

  onCommentKey(e: KeyboardEvent, el: HTMLTextAreaElement, t: Task): void {
    const list = this.suggestions();
    if (list.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = list.length;
        this.activeMention.set((this.activeMention() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        this.pick(list[this.activeMention()].user.username, el);
        return;
      }
      if (e.key === 'Escape') {
        e.stopPropagation(); // close the list, not the task panel
        this.mentionQuery.set(null);
        return;
      }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      this.addComment(t);
    }
  }

  pick(username: string, el: HTMLTextAreaElement): void {
    const caret = el.selectionStart ?? el.value.length;
    const before = this.newComment.slice(0, this.mentionStart);
    const after = this.newComment.slice(caret);
    this.newComment = `${before}@${username} ${after}`;
    this.mentionQuery.set(null);
    const pos = before.length + username.length + 2;
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  }

  closeMentionsSoon(): void {
    setTimeout(() => this.mentionQuery.set(null), 150);
  }

  /** Split a comment into text and @mention parts for highlighting. */
  parts(body: string): { text: string; mention: boolean; me: boolean }[] {
    const me = this.auth.user()?.username.toLowerCase();
    const usernames = new Set(this.ctx.members().map((m) => m.user.username.toLowerCase()));
    const out: { text: string; mention: boolean; me: boolean }[] = [];
    const re = /(^|[^\w@])@([A-Za-z0-9_.+-]+)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body))) {
      const name = m[2].replace(/\.+$/, '');
      if (!usernames.has(name.toLowerCase())) continue;
      const start = m.index + m[1].length;
      if (start > last) out.push({ text: body.slice(last, start), mention: false, me: false });
      out.push({ text: '@' + name, mention: true, me: name.toLowerCase() === me });
      last = start + 1 + name.length;
    }
    if (last < body.length) out.push({ text: body.slice(last), mention: false, me: false });
    return out;
  }

  addComment(t: Task): void {
    const body = this.newComment.trim();
    if (!body) return;
    this.api.comments(this.ctx.id()).create({ task: t.id, body }).subscribe({
      next: (c) => {
        this.comments.update((list) => [...list, c]);
        this.newComment = '';
      },
      error: (e) => this.error.set(errorMessage(e)),
    });
  }

  async deleteComment(c: Comment): Promise<void> {
    const ok = await this.ui.confirm({ title: 'Delete comment?', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    this.api.comments(this.ctx.id()).remove(c.id).subscribe({
      next: () => this.comments.update((list) => list.filter((x) => x.id !== c.id)),
      error: (e) => this.error.set(errorMessage(e)),
    });
  }
}
