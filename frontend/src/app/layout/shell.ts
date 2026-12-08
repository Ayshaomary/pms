import { Component, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { AuthService } from '../core/auth.service';
import { Icon } from '../shared/icon';
import { Logo } from '../shared/logo';
import { NotificationBell } from './notification-bell';
import { initials } from '../shared/util';

type Theme = 'auto' | 'light' | 'dark';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, Logo, NotificationBell],
  template: `
    <header class="topbar no-print">
      <div class="topbar-inner">
        <a routerLink="/projects" class="brand" aria-label="PMS by ByteSphere Technologies, projects">
          <app-logo [height]="26" class="hide-sm" />
          <app-logo variant="mark" [height]="26" class="show-sm" />
          <span class="product">PMS</span>
        </a>
        <nav class="row">
          <a routerLink="/projects" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="row" style="gap: 6px"><app-icon name="folder" [size]="15" />Projects</a>
        </nav>
        <span class="spacer"></span>
        <app-notification-bell />
        <button class="btn ghost sm" (click)="cycleTheme()" [title]="'Theme: ' + theme() + ' (click to change)'"
                [attr.aria-label]="'Theme: ' + theme() + '. Click to change.'">
          <app-icon [name]="theme() === 'dark' ? 'moon' : theme() === 'light' ? 'sun' : 'contrast'" />
          <span class="hide-sm">{{ theme() === 'dark' ? 'Dark' : theme() === 'light' ? 'Light' : 'Auto' }}</span>
        </button>
        @if (auth.user(); as u) {
          <a routerLink="/account" class="row user" title="Account">
            <span class="avatar">{{ initials(u.name) }}</span>
            <span class="hide-sm">{{ u.name }}</span>
          </a>
          <button class="btn ghost sm" (click)="auth.logout()" title="Log out" aria-label="Log out"><app-icon name="logout" /><span class="hide-sm">Log out</span></button>
        }
      </div>
    </header>
    <router-outlet />
  `,
  styles: `
    .topbar {
      position: sticky; top: 0; z-index: 20;
      background: var(--glass); border-bottom: 1px solid var(--glass-border);
      -webkit-backdrop-filter: blur(18px) saturate(160%); backdrop-filter: blur(18px) saturate(160%);
      box-shadow: 0 1px 0 var(--border), 0 8px 24px -18px rgb(8 60 90 / 0.4);
    }
    .topbar-inner { max-width: 1320px; margin: 0 auto; padding: 0 16px; height: 52px; display: flex; align-items: center; gap: 16px; }
    .brand { font-weight: 800; font-size: 17px; letter-spacing: 0.02em; color: var(--text); display: flex; align-items: center; gap: 10px; }
    /* Product name, set apart from the company logo by a thin divider. */
    .product { padding-left: 10px; border-left: 1px solid var(--border-strong); line-height: 22px; }
    .show-sm { display: none; }
    @media (max-width: 640px) { .show-sm { display: inline-flex; } }
    .brand:hover { text-decoration: none; }
    nav a { color: var(--text-2); font-weight: 700; padding: 6px 12px; border-radius: 999px; }
    nav a:hover { text-decoration: none; background: var(--accent-soft); color: var(--text); }
    nav a.active { color: var(--accent-ink); background: var(--accent-soft); }
    .user { color: var(--text); font-weight: 700; padding: 3px 10px 3px 3px; border-radius: 999px; }
    .user:hover { background: var(--accent-soft); }
    @media (max-width: 640px) {
      .topbar-inner { gap: 6px; padding: 0 10px; }
      nav a { padding: 6px 8px; }
      .user { padding: 3px; }
    }
    .user:hover { text-decoration: none; }
  `,
})
export class Shell {
  auth = inject(AuthService);
  initials = initials;
  theme = signal<Theme>(this.readTheme());

  private readTheme(): Theme {
    try {
      const t = localStorage.getItem('pms-theme');
      if (t === 'light' || t === 'dark') {
        document.documentElement.dataset['theme'] = t;
        return t;
      }
    } catch {
      /* storage unavailable */
    }
    return 'auto';
  }

  cycleTheme(): void {
    const next: Theme = this.theme() === 'auto' ? 'dark' : this.theme() === 'dark' ? 'light' : 'auto';
    this.theme.set(next);
    const root = document.documentElement;
    if (next === 'auto') delete root.dataset['theme'];
    else root.dataset['theme'] = next;
    try {
      if (next === 'auto') localStorage.removeItem('pms-theme');
      else localStorage.setItem('pms-theme', next);
    } catch {
      /* ignore */
    }
  }
}
