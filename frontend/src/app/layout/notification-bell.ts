import { Component, ElementRef, HostListener, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import { ApiService } from '../core/api.service';
import { AppNotification, NotificationKind } from '../core/models';
import { UiService } from '../core/ui.service';
import { Icon } from '../shared/icon';
import { pollWhileVisible, timeAgo } from '../shared/util';

const KIND_ICON: Record<NotificationKind, string> = {
  assigned: 'user',
  mentioned: 'at',
  commented: 'message',
  blocked: 'ban',
  overdue: 'clock',
  milestone_done: 'flag',
  added: 'users',
  invited: 'users',
  invite_accepted: 'check',
  invite_declined: 'x',
};

@Component({
  selector: 'app-notification-bell',
  imports: [Icon],
  template: `
    <button class="btn ghost sm bell" (click)="toggle()" [attr.aria-expanded]="open()"
            [attr.aria-label]="unread() ? unread() + ' unread notifications' : 'Notifications'" title="Notifications">
      <app-icon name="bell" />
      @if (unread()) { <span class="badge num">{{ unread() > 99 ? '99+' : unread() }}</span> }
    </button>

    @if (open()) {
      <div class="panel" role="dialog" aria-label="Notifications">
        <div class="panel-head">
          <h3>Notifications</h3>
          <span class="spacer"></span>
          @if (unread()) { <button class="btn ghost sm" (click)="markAll()">Mark all read</button> }
        </div>
        @if (loading() && !items().length) {
          <div class="stack" style="padding: 12px">@for (i of [1, 2, 3]; track i) { <div class="skeleton" style="height: 40px"></div> }</div>
        } @else if (!items().length) {
          <div class="empty-state" style="padding: 28px 16px">
            <span class="icon-circle"><app-icon name="bell" [size]="20" /></span>
            <p>You're all caught up. You'll be alerted here when tasks are assigned to you, you're mentioned, or work gets blocked or overdue.</p>
          </div>
        } @else {
          <ul class="list">
            @for (n of items(); track n.id) {
              <li>
                <button class="item" [class.unread]="!n.is_read" [attr.data-kind]="n.kind" (click)="go(n)">
                  <span class="kind"><app-icon [name]="icon(n.kind)" [size]="15" /></span>
                  <span class="body">
                    <span class="text">{{ n.text }}</span>
                    <span class="faint">{{ n.project_name }} · {{ timeAgo(n.created_at) }}</span>
                  </span>
                  @if (!n.is_read) { <span class="dot" aria-label="Unread"></span> }
                </button>
              </li>
            }
          </ul>
        }
      </div>
    }
  `,
  styles: `
    :host { position: relative; }
    .bell { position: relative; }
    .badge {
      position: absolute; top: 1px; right: 0; min-width: 17px; height: 17px; padding: 0 4px; border-radius: 9px;
      background: var(--critical); color: #fff; font-size: 10.5px; font-weight: 700; display: flex; align-items: center; justify-content: center;
      border: 2px solid var(--surface);
    }
    .panel {
      position: absolute; right: 0; top: calc(100% + 8px); width: min(400px, calc(100vw - 24px)); max-height: min(560px, 75vh);
      display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
      box-shadow: 0 16px 40px rgb(0 0 0 / 0.2); z-index: 60; overflow: hidden;
    }
    @media (max-width: 640px) { .panel { position: fixed; right: 12px; top: 56px; } }
    .panel-head { display: flex; align-items: center; padding: 10px 10px 10px 16px; border-bottom: 1px solid var(--border); }
    .list { list-style: none; margin: 0; padding: 4px; overflow-y: auto; }
    .item {
      width: 100%; display: flex; gap: 10px; align-items: flex-start; padding: 10px; border: 0; border-radius: 8px;
      background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer;
    }
    .item:hover { background: var(--surface-2); }
    .item.unread { background: var(--accent-soft); }
    .item.unread:hover { filter: brightness(0.98); }
    .kind { flex: none; display: inline-flex; padding: 6px; border-radius: 50%; background: var(--surface-2); color: var(--text-2); }
    .item[data-kind='blocked'] .kind, .item[data-kind='overdue'] .kind { color: var(--critical-ink); }
    .item[data-kind='milestone_done'] .kind { color: var(--good-ink); }
    .item[data-kind='mentioned'] .kind, .item[data-kind='assigned'] .kind { color: var(--accent-ink); }
    .body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .text { font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; }
    .item.unread .text { font-weight: 600; }
    .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); margin-top: 6px; }
  `,
})
export class NotificationBell implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);
  private ui = inject(UiService);
  private host = inject(ElementRef<HTMLElement>);
  timeAgo = timeAgo;

  open = signal(false);
  loading = signal(false);
  unread = signal(0);
  items = signal<AppNotification[]>([]);
  private newestSeen = 0;
  private stopPoll?: () => void;

  ngOnInit(): void {
    this.refreshCount(true);
    this.stopPoll = pollWhileVisible(() => this.refreshCount(false), 30000);
  }

  ngOnDestroy(): void {
    this.stopPoll?.();
  }

  icon(kind: NotificationKind): string {
    return KIND_ICON[kind] ?? 'bell';
  }

  /** Poll the unread count; toast when something new has arrived since the last check. */
  refreshCount(first: boolean): void {
    this.api.unreadCount().subscribe({
      next: ({ unread, latest }) => {
        this.unread.set(unread);
        if (latest && latest.id > this.newestSeen) {
          if (!first && !this.open()) {
            this.ui.toast(latest.text, 'info', { label: 'View', run: () => this.go(latest) });
          }
          this.newestSeen = latest.id;
        }
        if (this.open()) this.loadList();
      },
      error: () => {
        /* session expiry is handled globally */
      },
    });
  }

  toggle(): void {
    this.open.set(!this.open());
    if (this.open()) this.loadList();
  }

  loadList(): void {
    this.loading.set(true);
    this.api.notifications(30).subscribe({
      next: (r) => {
        this.items.set(r.results);
        this.unread.set(r.unread);
        if (r.results[0]) this.newestSeen = Math.max(this.newestSeen, r.results[0].id);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  go(n: AppNotification): void {
    this.open.set(false);
    if (!n.is_read) {
      this.api.markRead(n.id).subscribe(() => this.refreshCount(false));
      this.items.update((list) => list.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
    }
    // Invitations are answered on the projects page; the invitee can't open the project yet.
    if (n.kind === 'invited') {
      this.router.navigate(['/projects'], { queryParams: { invite: n.id } });
      return;
    }
    const base = ['/projects', n.project];
    if (n.kind === 'invite_accepted' || n.kind === 'invite_declined') this.router.navigate([...base, 'team']);
    else if (n.task) this.router.navigate([...base, 'tasks'], { queryParams: { task: n.task } });
    else if (n.milestone) this.router.navigate([...base, 'milestones']);
    else this.router.navigate([...base, 'dashboard']);
  }

  markAll(): void {
    this.api.markAllRead().subscribe(() => {
      this.unread.set(0);
      this.items.update((list) => list.map((x) => ({ ...x, is_read: true })));
    });
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.open.set(false);
  }
}
