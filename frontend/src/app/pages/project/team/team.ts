import { Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';

import { ApiService } from '../../../core/api.service';
import { AuthService } from '../../../core/auth.service';
import { ROLES, errorMessage, label } from '../../../core/labels';
import { Invitation, Member, Project, Role } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { UiService } from '../../../core/ui.service';
import { Icon } from '../../../shared/icon';
import { PluralPipe } from '../../../shared/plural.pipe';
import { cleanPayload, fmtDate, initials } from '../../../shared/util';
import { WorkbookImport } from '../../../shared/workbook-import';

@Component({
  selector: 'app-team',
  imports: [FormsModule, Icon, WorkbookImport, PluralPipe],
  template: `
    <div class="grid cols-2">
      <section class="card">
        <div class="card-head"><h2>Team</h2><span class="faint num">{{ ctx.members().length | plural: 'member' }}</span></div>
        @if (error()) { <div class="alert error">{{ error() }}</div> }

        @if (ctx.canManage()) {
          <form class="add" (ngSubmit)="add()">
            <input name="identifier" placeholder="Username or email" [(ngModel)]="identifier" />
            <select name="role" [(ngModel)]="newRole">
              @for (r of assignableRoles(); track r.value) { <option [value]="r.value">{{ r.label }}</option> }
            </select>
            <button class="btn primary" [disabled]="!identifier.trim() || inviting()">Invite</button>
          </form>
          <p class="faint" style="margin: 0 0 12px">Teammates must register first. They join once they accept the invitation.</p>
        }

        <ul class="members">
          @for (m of ctx.members(); track m.id) {
            <li>
              <span class="avatar">{{ initials(m.user.name) }}</span>
              <div class="who">
                <b>{{ m.user.name }}</b>@if (m.user.id === auth.user()?.id) { <span class="faint you">(you)</span> }
                <div class="faint">{{ m.user.username }}@if (m.email) { · {{ m.email }} }</div>
              </div>
              @if (canChange(m)) {
                <select class="compact" [ngModel]="m.role" (ngModelChange)="setRole(m, $event)" [attr.aria-label]="'Role for ' + m.user.name">
                  @for (r of assignableRoles(); track r.value) { <option [value]="r.value">{{ r.label }}</option> }
                </select>
                @if (m.user.id !== auth.user()?.id) {
                  <button class="btn ghost sm danger" (click)="remove(m)" title="Remove from project">Remove</button>
                }
              } @else {
                <span class="chip role">{{ label(m.role) }}</span>
              }
            </li>
          }
        </ul>

        @if (ctx.canManage() && invitations().length) {
          <h3 class="pending-h">Pending invitations <span class="faint num">{{ invitations().length }}</span></h3>
          <ul class="members">
            @for (inv of invitations(); track inv.id) {
              <li>
                <span class="avatar pending">{{ initials(inv.user.name) }}</span>
                <div class="who">
                  <b>{{ inv.user.name }}</b> <span class="chip warn-soft">Awaiting reply</span>
                  <div class="faint">{{ inv.user.username }} · {{ inv.email }}</div>
                  <div class="faint">
                    Invited {{ fmtDate(inv.created_at, false) }}@if (inv.invited_by) { by {{ inv.invited_by.name }} }
                  </div>
                </div>
                <span class="chip role">{{ label(inv.role) }}</span>
                @if (inv.role !== 'owner' || ctx.isOwner()) {
                  <button class="btn ghost sm danger" (click)="withdraw(inv)" title="Withdraw invitation">Withdraw</button>
                }
              </li>
            }
          </ul>
        }

        <div class="row" style="margin-top: 16px">
          <span class="spacer"></span>
          <button class="btn sm danger" (click)="leave()">Leave project</button>
        </div>
        <details class="roles">
          <summary class="faint">What can each role do?</summary>
          <ul class="faint">
            <li><b>Viewer</b> — sees everything, comments on tasks.</li>
            <li><b>Developer</b> — creates and updates tasks (Status, % Done, owner), risks and issues.</li>
            <li><b>Project manager</b> — plus sprints, milestones, CSV import, team and settings, deleting items.</li>
            <li><b>Owner</b> — plus managing owners and deleting the project.</li>
          </ul>
        </details>
      </section>

      <section class="card">
        <h2>Project settings</h2>
        @if (settingsMsg()) { <div class="alert" [class.info]="!settingsErr()" [class.error]="settingsErr()">{{ settingsMsg() }}</div> }
        <form (ngSubmit)="saveSettings()">
          <fieldset [disabled]="!ctx.canManage()">
            <div class="form-grid">
              <label class="field full"><span>Name</span><input name="name" required [(ngModel)]="settings.name" /></label>
              <label class="field"><span>Code</span><input name="code" [(ngModel)]="settings.code" /></label>
              <label class="field"><span>Release date</span><input name="rel" type="date" [(ngModel)]="settings.release_date" /></label>
              <label class="field"><span>Window start</span><input name="start" type="date" [(ngModel)]="settings.start_date" /></label>
              <label class="field"><span>Window end</span><input name="end" type="date" [(ngModel)]="settings.end_date" /></label>
              <label class="field full"><span>Description</span><textarea name="desc" [(ngModel)]="settings.description"></textarea></label>
            </div>
          </fieldset>
          @if (ctx.canManage()) {
            <div class="form-actions">
              @if (ctx.isOwner()) { <button type="button" class="btn danger" (click)="deleteProject()">Delete project</button><span class="spacer"></span> }
              <button class="btn primary">Save settings</button>
            </div>
          }
        </form>

        <div class="excel">
          <h3>Excel workbook</h3>
          <p class="faint">
            The whole project — details, sprints, milestones, tasks, risks and issues — in one spreadsheet.
            @if (ctx.canManage()) {
              Edit it and import it back to update the project, as often as you like. You can also import a developer
              task distribution (Word .docx) to add its sprints and assign its tasks.
            }
          </p>
          <div class="row" style="gap: 8px; flex-wrap: wrap">
            <a class="btn sm" [href]="api.workbookUrl(ctx.id())" download><app-icon name="download" [size]="15" /> Download workbook</a>
            @if (ctx.canManage()) {
              <button class="btn sm" (click)="showExcel.set(true)"><app-icon name="upload" [size]="15" /> Import updates</button>
            }
          </div>
        </div>
      </section>
    </div>

    @if (showExcel()) {
      <app-workbook-import [projectId]="ctx.id()" (imported)="onExcelImported($event)" (closed)="showExcel.set(false)" />
    }
  `,
  styles: `
    fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
    .add { display: flex; gap: 8px; margin-bottom: 6px; flex-wrap: wrap; }
    .add input { flex: 1 1 180px; }
    .add select { width: auto; }
    .members { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; }
    .members li { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
    .who { flex: 1; min-width: 160px; overflow-wrap: anywhere; }
    .excel { margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border); }
    .excel h3 { font-size: 14px; margin: 0 0 4px; }
    .excel p { margin: 0 0 10px; }
    .pending-h { font-size: 14px; margin: 20px 0 4px; }
    .avatar.pending { opacity: 0.55; }
    .you { margin-left: 4px; }
    .chip.warn-soft { margin-left: 6px; font-size: 11px; color: var(--warning-ink); }
    .chip.warn-soft::before { background: var(--warning); }
    .roles { margin-top: 16px; }
    .roles ul { padding-left: 18px; margin: 8px 0 0; display: flex; flex-direction: column; gap: 4px; }
  `,
})
export class TeamPage {
  api = inject(ApiService);
  private router = inject(Router);
  auth = inject(AuthService);
  ctx = inject(ProjectContext);
  private ui = inject(UiService);
  label = label;
  initials = initials;
  fmtDate = fmtDate;

  identifier = '';
  newRole: Role = 'developer';
  error = signal<string | null>(null);
  invitations = signal<Invitation[]>([]);
  inviting = signal(false);
  showExcel = signal(false);
  settingsMsg = signal<string | null>(null);
  settingsErr = signal(false);
  settings = this.initialSettings();

  constructor() {
    // The project (and so the viewer's role) may arrive after the page is created.
    effect(() => {
      if (this.ctx.canManage()) this.loadInvitations();
    });
  }

  /** Refresh everything the workbook can change. */
  onExcelImported(p: Project): void {
    this.ctx.project.set(p);
    this.settings = this.initialSettings();
    this.ctx.reloadSprints();
    this.ctx.reloadMilestones();
  }

  loadInvitations(): void {
    if (!this.ctx.id() || !this.ctx.canManage()) return;
    this.api.invitations(this.ctx.id()).list().subscribe({ next: (i) => this.invitations.set(i), error: () => {} });
  }

  private initialSettings() {
    const p = this.ctx.project();
    return {
      name: p?.name ?? '', code: p?.code ?? '', description: p?.description ?? '',
      start_date: p?.start_date ?? '', end_date: p?.end_date ?? '', release_date: p?.release_date ?? '',
    };
  }

  assignableRoles() {
    return this.ctx.isOwner() ? ROLES : ROLES.filter((r) => r.value !== 'owner');
  }

  canChange(m: Member): boolean {
    if (!this.ctx.canManage()) return false;
    return m.role !== 'owner' || this.ctx.isOwner();
  }

  add(): void {
    this.error.set(null);
    this.inviting.set(true);
    this.api.invitations(this.ctx.id()).create({ identifier: this.identifier.trim(), role: this.newRole }).subscribe({
      next: (inv) => {
        this.identifier = '';
        this.inviting.set(false);
        this.invitations.update((list) => [inv, ...list]);
        this.ui.success(`Invitation sent to ${inv.user.name} as ${label(inv.role)}`);
      },
      error: (e) => {
        this.inviting.set(false);
        this.error.set(errorMessage(e));
      },
    });
  }

  async withdraw(inv: Invitation): Promise<void> {
    const ok = await this.ui.confirm({
      title: `Withdraw invitation for ${inv.user.name}?`, confirmLabel: 'Withdraw', danger: true,
      message: 'They will no longer be able to join with this invitation.',
    });
    if (!ok) return;
    this.api.invitations(this.ctx.id()).remove(inv.id).subscribe({
      next: () => {
        this.invitations.update((list) => list.filter((x) => x.id !== inv.id));
        this.ui.success(`Invitation for ${inv.user.name} withdrawn`);
      },
      error: (e) => {
        this.error.set(errorMessage(e));
        this.loadInvitations();
      },
    });
  }

  setRole(m: Member, role: Role): void {
    this.error.set(null);
    this.api.members(this.ctx.id()).update(m.id, { role }).subscribe({
      next: () => {
        this.ctx.reloadMembers();
        this.ui.success(`${m.user.name} is now ${label(role)}`);
        if (m.user.id === this.auth.user()?.id) this.ctx.reloadProject();
      },
      error: (e) => {
        this.error.set(errorMessage(e));
        this.ctx.reloadMembers();
      },
    });
  }

  async remove(m: Member): Promise<void> {
    const ok = await this.ui.confirm({
      title: `Remove ${m.user.name}?`, confirmLabel: 'Remove', danger: true,
      message: 'They lose access to this project. Their tasks stay assigned to them.',
    });
    if (!ok) return;
    this.api.members(this.ctx.id()).remove(m.id).subscribe({
      next: () => {
        this.ctx.reloadMembers();
        this.ui.success(`${m.user.name} removed`);
      },
      error: (e) => this.error.set(errorMessage(e)),
    });
  }

  async leave(): Promise<void> {
    const me = this.ctx.members().find((m) => m.user.id === this.auth.user()?.id);
    if (!me) return;
    const ok = await this.ui.confirm({
      title: 'Leave this project?', confirmLabel: 'Leave project', danger: true,
      message: 'You will lose access until someone invites you again.',
    });
    if (!ok) return;
    this.api.members(this.ctx.id()).remove(me.id).subscribe({
      next: () => {
        this.ui.success('You left the project');
        this.router.navigate(['/projects']);
      },
      error: (e) => this.error.set(errorMessage(e)),
    });
  }

  saveSettings(): void {
    this.api.updateProject(this.ctx.id(), cleanPayload(this.settings)).subscribe({
      next: (p) => {
        this.ctx.project.set(p);
        this.settingsMsg.set(null);
        this.ui.success('Project settings saved');
      },
      error: (e) => {
        this.settingsErr.set(true);
        this.settingsMsg.set(errorMessage(e));
      },
    });
  }

  async deleteProject(): Promise<void> {
    const p = this.ctx.project();
    if (!p) return;
    const ok = await this.ui.confirm({
      title: 'Delete project permanently?', danger: true, confirmLabel: 'Delete project', typeToConfirm: p.name,
      message: `This deletes “${p.name}” with all its sprints, tasks, comments, risks and issues, for everyone. It cannot be undone.`,
    });
    if (!ok) return;
    this.api.deleteProject(p.id).subscribe({
      next: () => {
        this.ui.success(`“${p.name}” deleted`);
        this.router.navigate(['/projects']);
      },
      error: (e) => {
        this.settingsErr.set(true);
        this.settingsMsg.set(errorMessage(e));
      },
    });
  }
}
