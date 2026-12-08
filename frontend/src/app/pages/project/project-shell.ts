import { Component, DestroyRef, ElementRef, afterEveryRender, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { label } from '../../core/labels';
import { ProjectContext } from '../../core/project-context';
import { Icon } from '../../shared/icon';
import { fmtDate } from '../../shared/util';

@Component({
  selector: 'app-project-shell',
  providers: [ProjectContext], // one per project page; routed children inject it
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    <div class="page">
      @if (ctx.error(); as err) {
        <div class="card empty">
          <h2>{{ err }}</h2>
          <p><a routerLink="/projects">Back to projects</a></p>
        </div>
      } @else if (ctx.project(); as p) {
        <div class="head no-print">
          <div class="crumbs faint"><a routerLink="/projects">Projects</a> / {{ p.code || p.name }}</div>
          <div class="row wrap">
            <h1>{{ p.name }}</h1>
            <span class="chip role">{{ label(p.my_role) }}</span>
          </div>
          @if (p.start_date || p.release_date) {
            <div class="faint">
              @if (p.start_date) { <span>Window {{ fmtDate(p.start_date, false) }} – {{ fmtDate(p.end_date) }}</span> }
              @if (p.start_date && p.release_date) { · }
              @if (p.release_date) { <span>Release {{ fmtDate(p.release_date) }}</span> }
            </div>
          }
        </div>
        <nav class="tabs no-print" aria-label="Project sections" #tabsEl (scroll)="updateFade()"
             [class.fade-left]="fade().left" [class.fade-right]="fade().right">
          @for (t of tabs; track t.path) {
            <a [routerLink]="t.path" routerLinkActive="active"><app-icon [name]="t.icon" [size]="15" />{{ t.label }}</a>
          }
          <a routerLink="report" routerLinkActive="active"><app-icon name="printer" [size]="15" />{{ ctx.isOwner() ? 'Reports' : 'My report' }}</a>
        </nav>
        <router-outlet />
      } @else {
        <div class="stack" aria-busy="true" aria-label="Loading project">
          <div class="skeleton" style="height: 12px; width: 120px"></div>
          <div class="skeleton" style="height: 26px; width: 260px"></div>
          <div class="skeleton" style="height: 38px"></div>
          <div class="skeleton" style="height: 320px"></div>
        </div>
      }
    </div>
  `,
  styles: `
    .head { display: flex; flex-direction: column; gap: 4px; margin-bottom: 14px; }
    .tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--border); margin-bottom: 20px; overflow-x: auto; }
    .tabs a {
      position: relative; display: inline-flex; align-items: center; gap: 7px; padding: 10px 14px; margin-bottom: -1px;
      color: var(--text-2); font-weight: 700; white-space: nowrap; border-radius: 14px 14px 0 0;
      transition: color 0.15s, background-color 0.15s;
    }
    .tabs a:hover { color: var(--text); text-decoration: none; background: color-mix(in srgb, var(--accent-soft) 60%, transparent); }
    .tabs a.active { color: var(--accent-ink); background: color-mix(in srgb, var(--accent-soft) 80%, transparent); }
    .tabs a.active::after { /* water line under the current tab */
      content: ''; position: absolute; left: 10px; right: 10px; bottom: 0; height: 3px; border-radius: 3px 3px 0 0;
      background: linear-gradient(90deg, var(--aqua), var(--accent));
    }
    .tabs a app-icon { color: var(--text-3); }
    .tabs a.active app-icon { color: var(--accent); }
    .tabs { position: relative; scrollbar-width: none; } /* relative: tab offsetLeft is measured from the bar */
    .tabs::-webkit-scrollbar { display: none; }
    /* Fade the edge that has more tabs hidden behind it (phones). */
    .tabs.fade-right { mask-image: linear-gradient(to right, #000 calc(100% - 40px), transparent); }
    .tabs.fade-left { mask-image: linear-gradient(to left, #000 calc(100% - 40px), transparent); }
    .tabs.fade-left.fade-right { mask-image: linear-gradient(to right, transparent, #000 40px, #000 calc(100% - 40px), transparent); }
  `,
})
export class ProjectShell {
  ctx = inject(ProjectContext);
  label = label;
  fmtDate = fmtDate;
  tabs = [
    { path: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { path: 'tasks', label: 'Task tracker', icon: 'list' },
    { path: 'sprints', label: 'Sprints', icon: 'sprint' },
    { path: 'milestones', label: 'Milestones', icon: 'flag' },
    { path: 'risks', label: 'Risks', icon: 'alert' },
    { path: 'issues', label: 'Issues', icon: 'bug' },
    { path: 'activity', label: 'Activity', icon: 'activity' },
    { path: 'team', label: 'Team & settings', icon: 'users' },
  ];

  private tabsEl = viewChild<ElementRef<HTMLElement>>('tabsEl');
  fade = signal({ left: false, right: false });
  private lastActive: Element | null = null;

  constructor() {
    // Keep the current tab visible on narrow screens, and show which edge hides more tabs.
    afterEveryRender(() => {
      const nav = this.tabsEl()?.nativeElement;
      if (!nav) return;
      const active = nav.querySelector<HTMLElement>('a.active');
      if (active && active !== this.lastActive) {
        this.lastActive = active;
        const hidden = active.offsetLeft < nav.scrollLeft
          || active.offsetLeft + active.offsetWidth > nav.scrollLeft + nav.clientWidth;
        if (hidden) nav.scrollTo({ left: active.offsetLeft - 16 });
      }
      this.updateFade();
    });
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((pm) => this.ctx.load(Number(pm.get('id'))));
  }

  updateFade(): void {
    const nav = this.tabsEl()?.nativeElement;
    if (!nav) return;
    const next = { left: nav.scrollLeft > 2, right: nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2 };
    const cur = this.fade();
    if (cur.left !== next.left || cur.right !== next.right) this.fade.set(next);
  }
}
