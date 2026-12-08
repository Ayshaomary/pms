import { Component, OnInit, inject, signal } from '@angular/core';

import { ApiService } from '../../../core/api.service';
import { errorMessage } from '../../../core/labels';
import { ActivityItem } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { ActivityList } from '../../../shared/activity-list';
import { Icon } from '../../../shared/icon';

@Component({
  selector: 'app-activity',
  imports: [ActivityList, Icon],
  template: `
    <div class="card" style="max-width: 820px">
      <div class="card-head"><h2>Activity</h2><span class="faint">Every change your team makes in this project.</span></div>
      @if (error()) {
        <div class="alert error">
          {{ error() }} <button class="btn ghost sm" (click)="loadMore()">Try again</button>
        </div>
      }
      @if (loading() && !items().length) {
        <div class="stack" aria-busy="true" aria-label="Loading activity">
          @for (i of [1, 2, 3, 4, 5]; track i) { <div class="skeleton" style="height: 38px"></div> }
        </div>
      } @else if (!items().length && !error()) {
        <div class="empty-state">
          <span class="icon-circle"><app-icon name="activity" [size]="22" /></span>
          <h3>No activity yet</h3>
          <p>Changes to tasks, sprints, milestones, risks, issues and the team will appear here as they happen.</p>
        </div>
      } @else {
        <app-activity-list [items]="items()" />
      }
      @if (more()) {
        <div class="row" style="justify-content: center; margin-top: 16px">
          <button class="btn sm" (click)="loadMore()" [disabled]="loading()">{{ loading() ? 'Loading…' : 'Load older' }}</button>
        </div>
      }
    </div>
  `,
})
export class ActivityPage implements OnInit {
  private api = inject(ApiService);
  private ctx = inject(ProjectContext);
  items = signal<ActivityItem[]>([]);
  more = signal(false);
  loading = signal(true);
  error = signal<string | null>(null);
  private pageSize = 50;

  ngOnInit(): void {
    this.loadMore();
  }

  loadMore(): void {
    const list = this.items();
    this.loading.set(true);
    this.error.set(null);
    this.api.activity(this.ctx.id(), this.pageSize, list.length ? list[list.length - 1].id : undefined).subscribe({
      next: (page) => {
        this.items.set([...list, ...page]);
        this.more.set(page.length === this.pageSize);
        this.loading.set(false);
      },
      error: (e) => {
        this.error.set(`Couldn't load activity. ${errorMessage(e)}`);
        this.loading.set(false);
      },
    });
  }
}
