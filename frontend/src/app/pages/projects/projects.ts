import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { ApiService } from '../../core/api.service';
import { errorMessage, label } from '../../core/labels';
import { MyInvitation, Project } from '../../core/models';
import { UiService } from '../../core/ui.service';
import { PluralPipe } from '../../shared/plural.pipe';
import { cleanPayload, fmtDate, localIsoDate } from '../../shared/util';
import { Modal } from '../../shared/modal';
import { Icon } from '../../shared/icon';
import { WorkbookImport } from '../../shared/workbook-import';

@Component({
  selector: 'app-projects',
  imports: [FormsModule, RouterLink, Modal, Icon, WorkbookImport, PluralPipe],
  template: `
    <div class="page">
      <div class="page-head">
        <div>
          <h1>Projects</h1>
          <p class="muted" style="margin: 4px 0 0">Projects you're a member of.</p>
        </div>
        <span class="spacer"></span>
        <button class="btn" (click)="showExcel.set(true)" title="Create a project from an Excel template or a Word task distribution">
          <app-icon name="upload" /> Import from file
        </button>
        <button class="btn primary" (click)="openCreate()"><app-icon name="plus" /> New project</button>
      </div>

      @if (invitations().length) {
        <section class="invites" aria-labelledby="invites-h">
          <h2 id="invites-h">Pending invitations</h2>
          <ul>
            @for (inv of invitations(); track inv.id) {
              <li class="card invite">
                <div class="who">
                  <div class="row">
                    @if (inv.project_code) { <span class="code">{{ inv.project_code }}</span> }
                    <b>{{ inv.project_name }}</b>
                    <span class="chip role">{{ label(inv.role) }}</span>
                  </div>
                  <div class="faint">
                    Invited by {{ inv.invited_by?.name ?? 'someone' }} · {{ fmtDate(inv.created_at) }}
                  </div>
                  @if (inv.project_description) { <p class="muted desc">{{ inv.project_description }}</p> }
                </div>
                <div class="actions">
                  <button class="btn" [disabled]="answering() === inv.id" (click)="decline(inv)">Decline</button>
                  <button class="btn primary" [disabled]="answering() === inv.id" (click)="accept(inv)">
                    <app-icon name="check" /> Accept
                  </button>
                </div>
              </li>
            }
          </ul>
        </section>
      }

      @if (loading()) {
        <div class="cards" aria-busy="true">
          @for (i of [1, 2, 3]; track i) {
            <div class="card stack"><div class="skeleton" style="height: 20px; width: 60%"></div><div class="skeleton" style="height: 8px"></div><div class="skeleton" style="height: 12px; width: 80%"></div></div>
          }
        </div>
      } @else if (!projects().length) {
        <div class="card empty">
          <h2>No projects yet</h2>
          @if (invitations().length) {
            <p>Accept an invitation above to join a project, or start your own.</p>
          } @else {
            <p>Create a project, or ask a project manager to invite you by your username or email.</p>
          }
          <div class="row" style="justify-content: center; gap: 8px; flex-wrap: wrap">
            <button class="btn" (click)="showExcel.set(true)">Import from file</button>
            <button class="btn primary" (click)="openCreate()">Create your first project</button>
          </div>
        </div>
      } @else {
        <div class="cards">
          @for (p of projects(); track p.id) {
            <a class="card project" [routerLink]="['/projects', p.id]">
              <div class="row">
                @if (p.code) { <span class="code">{{ p.code }}</span> }
                <h2>{{ p.name }}</h2>
                <span class="spacer"></span>
                <span class="chip role">{{ label(p.my_role) }}</span>
              </div>
              @if (p.description) { <p class="muted desc">{{ p.description }}</p> }
              <div class="row progress">
                <div class="bar" style="flex: 1"><i [style.width.%]="pct(p)"></i></div>
                <span class="num">{{ pct(p) }}%</span>
              </div>
              <div class="row wrap faint">
                <span class="num">{{ p.sp_done }} / {{ p.sp_total }} SP</span> ·
                <span class="num">{{ p.task_count | plural: 'task' }}</span> ·
                <span class="num">{{ p.member_count | plural: 'member' }}</span>
                @if (p.release_date) { · <span>Release {{ fmtDate(p.release_date) }}</span> }
              </div>
            </a>
          }
        </div>
      }
    </div>

    @if (showExcel()) {
      <app-workbook-import (imported)="onExcelImported($event)" (closed)="showExcel.set(false)" />
    }

    @if (showCreate()) {
      <app-modal title="New project" (closed)="showCreate.set(false)">
        @if (error()) { <div class="alert error">{{ error() }}</div> }
        <form (ngSubmit)="create()">
          <div class="form-grid">
            <label class="field full"><span>Name *</span><input name="name" required [(ngModel)]="draft.name" /></label>
            <label class="field"><span>Code</span><input name="code" placeholder="e.g. PES" [(ngModel)]="draft.code" /></label>
            <label class="field"><span>Release date</span>
              <input type="date" name="release" [min]="tomorrow()" [(ngModel)]="draft.release_date" />
              <small class="faint">A future date</small>
            </label>
            <label class="field"><span>Window start</span>
              <input type="date" name="start" [min]="today()" [max]="startMax()" [(ngModel)]="draft.start_date" />
              <small class="faint">Today or later, not after window end or release</small>
            </label>
            <label class="field"><span>Window end</span>
              <input type="date" name="end" [min]="endMin()" [max]="draft.release_date || null" [(ngModel)]="draft.end_date" />
              <small class="faint">A future date, not after release</small>
            </label>
            <label class="field full"><span>Description</span><textarea name="desc" [(ngModel)]="draft.description"></textarea></label>
          </div>
          <div class="form-actions">
            <button type="button" class="btn" (click)="showCreate.set(false)">Cancel</button>
            <button class="btn primary" [disabled]="busy() || !draft.name">Create project</button>
          </div>
        </form>
      </app-modal>
    }
  `,
  styles: `
    .cards { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); }
    .project { color: var(--text); display: flex; flex-direction: column; gap: 10px; }
    .project:hover { text-decoration: none; border-color: var(--accent); }
    .code { font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: var(--accent); color: var(--on-accent); }
    .desc { margin: 0; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .invites { margin-bottom: 24px; }
    .invites h2 { font-size: 15px; margin: 0 0 10px; }
    .invites ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
    .invite { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; border-color: var(--accent); }
    .invite .who { flex: 1 1 240px; min-width: 0; display: flex; flex-direction: column; gap: 4px; overflow-wrap: anywhere; }
    .invite .actions { display: flex; gap: 8px; }
    .progress .num { font-weight: 650; min-width: 44px; text-align: right; }
  `,
})
export class ProjectsPage implements OnInit {
  private api = inject(ApiService);
  private router = inject(Router);
  private ui = inject(UiService);
  private route = inject(ActivatedRoute);
  label = label;
  fmtDate = fmtDate;

  projects = signal<Project[]>([]);
  invitations = signal<MyInvitation[]>([]);
  answering = signal<number | null>(null);
  loading = signal(true);
  showCreate = signal(false);
  showExcel = signal(false);
  busy = signal(false);
  error = signal<string | null>(null);
  draft = this.emptyDraft();

  ngOnInit(): void {
    this.api.projects().subscribe({
      next: (p) => {
        this.projects.set(p);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
    // Re-fetch when arriving from an invitation alert while already on this page.
    this.route.queryParamMap.subscribe(() => this.loadInvitations());
  }

  loadInvitations(): void {
    this.api.myInvitations().subscribe({ next: (i) => this.invitations.set(i), error: () => {} });
  }

  private dropInvitation(inv: MyInvitation): void {
    this.invitations.update((list) => list.filter((x) => x.id !== inv.id));
    this.answering.set(null);
  }

  accept(inv: MyInvitation): void {
    this.answering.set(inv.id);
    this.api.acceptInvitation(inv.id).subscribe({
      next: (project) => {
        this.dropInvitation(inv);
        this.projects.update((list) => [project, ...list.filter((p) => p.id !== project.id)]);
        this.ui.success(`You joined ${inv.project_name}`, { label: 'Open', run: () => this.router.navigate(['/projects', project.id]) });
      },
      error: (e) => {
        this.answering.set(null);
        this.ui.error(errorMessage(e));
      },
    });
  }

  async decline(inv: MyInvitation): Promise<void> {
    const ok = await this.ui.confirm({
      title: `Decline invitation to ${inv.project_name}?`, confirmLabel: 'Decline', danger: true,
      message: 'You won’t join the project. A project manager can invite you again later.',
    });
    if (!ok) return;
    this.answering.set(inv.id);
    this.api.declineInvitation(inv.id).subscribe({
      next: () => {
        this.dropInvitation(inv);
        this.ui.success(`Invitation to ${inv.project_name} declined`);
      },
      error: (e) => {
        this.answering.set(null);
        this.ui.error(errorMessage(e));
      },
    });
  }

  onExcelImported(project: Project): void {
    this.projects.update((list) => [project, ...list.filter((p) => p.id !== project.id)]);
  }

  pct(p: Project): number {
    return p.sp_total ? Math.round((p.sp_done * 1000) / p.sp_total) / 10 : 0;
  }

  private emptyDraft() {
    return { name: '', code: '', description: '', start_date: '', end_date: '', release_date: '' };
  }

  openCreate(): void {
    this.draft = this.emptyDraft();
    this.error.set(null);
    this.showCreate.set(true);
  }

  // Date inputs compare as YYYY-MM-DD strings.
  today(): string {
    return localIsoDate(0);
  }
  tomorrow(): string {
    return localIsoDate(1);
  }
  startMax(): string | null {
    const { end_date: end, release_date: rel } = this.draft;
    if (end && rel) return end < rel ? end : rel;
    return end || rel || null;
  }
  endMin(): string {
    const { start_date: start } = this.draft;
    return start && start > this.tomorrow() ? start : this.tomorrow();
  }

  /** Same rules the server enforces; returns the first problem, if any. */
  private dateProblem(): string | null {
    const { start_date: start, end_date: end, release_date: rel } = this.draft;
    const today = this.today();
    if (rel && rel <= today) return 'Release date must be a future date.';
    if (start && start < today) return 'Window start must be today or a future date.';
    if (end && end <= today) return 'Window end must be a future date.';
    if (start && end && start > end) return "Window start can't be after the window end.";
    if (start && rel && start > rel) return "Window start can't be after the release date.";
    if (end && rel && end > rel) return "Window end can't be after the release date.";
    return null;
  }

  create(): void {
    const problem = this.dateProblem();
    if (problem) {
      this.error.set(problem);
      this.ui.error(problem);
      return;
    }
    this.error.set(null);
    this.busy.set(true);
    this.api.createProject(cleanPayload(this.draft) as Partial<Project>).subscribe({
      next: (p) => this.router.navigate(['/projects', p.id, 'sprints']),
      error: (e) => {
        const msg = errorMessage(e);
        this.error.set(msg);
        this.ui.error(msg);
        this.busy.set(false);
      },
    });
  }
}
