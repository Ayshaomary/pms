import { Component, inject, input, output, signal } from '@angular/core';

import { ApiService } from '../core/api.service';
import { errorMessage } from '../core/labels';
import { Project, WorkbookImportResult } from '../core/models';
import { UiService } from '../core/ui.service';
import { Icon } from './icon';
import { Modal } from './modal';

const SHEETS = ['sprints', 'milestones', 'tasks', 'risks', 'issues'] as const;

/**
 * Import a project workbook (.xlsx) or a developer task distribution (.docx); the server tells
 * them apart by their contents. Without `projectId` it creates a new project; with one it
 * updates that project.
 */
@Component({
  selector: 'app-workbook-import',
  imports: [Modal, Icon],
  template: `
    <app-modal [title]="projectId() ? 'Update project from a file' : 'New project from a file'" (closed)="closed.emit()">
      @if (projectId()) {
        <p class="muted" style="margin-top: 0">
          Download the workbook, edit any sheet — project details, sprints, milestones, tasks, risks, issues — and
          import it back. Rows with an <b>ID</b> update that record; rows without one are added. You can do this as
          often as you like. Rows removed from the file are <b>not</b> deleted.
        </p>
        <a class="btn sm" [href]="api.workbookUrl(projectId()!)" download><app-icon name="download" [size]="15" /> Download current workbook</a>
      } @else {
        <p class="muted" style="margin-top: 0">
          Download the blank template, fill in the <b>Project</b> sheet and any sprints, milestones, tasks, risks and
          issues, then import it. You'll be the project's owner. Later, update it any time from the project's
          <b>Team</b> page.
        </p>
        <a class="btn sm" [href]="api.projectTemplateUrl()" download><app-icon name="download" [size]="15" /> Download blank template</a>
      }
      <p class="muted">
        Or import a <b>developer task distribution</b> written in Word (.docx). PMS finds its team, sprint and task
        tables, matches each developer to a project member by name, and adds the sprints and tasks. Importing it again
        updates the plan but keeps each task's status and % done.
      </p>

      <label class="dropzone">
        <app-icon name="upload" [size]="22" />
        <span>{{ file ? file.name : 'Choose an Excel workbook (.xlsx) or a Word task distribution (.docx)' }}</span>
        <input type="file" [accept]="accept" (change)="onFile($event)" />
      </label>

      @if (errors().length) {
        <div class="alert error" role="alert">
          <b>Nothing was imported.</b> Fix these in the file and try again:
          <ul>@for (e of errors(); track $index) { <li>{{ e }}</li> }</ul>
        </div>
      }
      @if (result(); as r) {
        <div class="alert info">
          <b>{{ r.created_project ? 'Project created.' : 'Project updated.' }}</b>
          @if (r.detected) { <div>Recognised: {{ r.detected }}</div> }
          <ul>
            @for (k of sheets; track k) {
              @if (r.summary[k].created || r.summary[k].updated) {
                <li>{{ k }}: {{ r.summary[k].created }} added, {{ r.summary[k].updated }} updated</li>
              }
            }
          </ul>
          @if (r.people?.length) {
            <table class="people">
              @if (r.assigned === false) { <caption>Matched only — the project owner assigns tasks.</caption> }
              <thead><tr><th>In the document</th><th>Project member</th><th class="n">Tasks</th><th class="n">SP</th></tr></thead>
              <tbody>
                @for (p of r.people; track p.name) {
                  <tr>
                    <td>{{ p.name }}@if (p.role) { <span class="faint"> · {{ p.role }}</span> }</td>
                    <td>@if (p.member) { {{ p.member }} } @else { <span class="unmatched">not a member</span> }</td>
                    <td class="n num">{{ p.tasks }}</td>
                    <td class="n num">{{ p.sp }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @if (r.warnings.length) {
            <details><summary>{{ r.warnings.length }} warning{{ r.warnings.length === 1 ? '' : 's' }}</summary>
              <ul>@for (w of r.warnings; track $index) { <li>{{ w }}</li> }</ul>
            </details>
          }
        </div>
      }

      <div class="form-actions">
        <button class="btn" (click)="closed.emit()">{{ result() ? 'Done' : 'Cancel' }}</button>
        @if (!result()) {
          <button class="btn primary" [disabled]="!file || busy()" (click)="run()">{{ busy() ? 'Importing…' : 'Import' }}</button>
        }
      </div>
    </app-modal>
  `,
  styles: `
    .dropzone {
      position: relative; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 22px; margin-top: 14px;
      border: 1.5px dashed var(--border-strong); border-radius: 10px; color: var(--text-2); cursor: pointer; text-align: center;
    }
    .dropzone:hover { border-color: var(--accent); color: var(--accent-ink); }
    .dropzone input { position: absolute; width: 1px; height: 1px; opacity: 0; }
    .alert { margin-top: 12px; max-height: 260px; overflow-y: auto; }
    .alert ul { margin: 6px 0 0; padding-left: 18px; }
    li { overflow-wrap: anywhere; text-transform: none; }
    .people { margin-top: 10px; font-size: 13px; color: var(--text); }
    .people th, .people td { padding: 5px 8px; }
    .people .n { text-align: right; }
    .people caption { text-align: left; font-weight: 650; padding-bottom: 4px; }
    .unmatched { color: var(--warning-ink, var(--text-2)); font-weight: 650; }
  `,
})
export class WorkbookImport {
  api = inject(ApiService);
  private ui = inject(UiService);

  /** Set to update an existing project; leave empty to create a new one. */
  projectId = input<number | null>(null);
  imported = output<Project>();
  closed = output<void>();

  sheets = SHEETS;
  accept = [
    '.xlsx', '.docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ].join(',');
  file: File | null = null;
  busy = signal(false);
  errors = signal<string[]>([]);
  result = signal<WorkbookImportResult | null>(null);

  onFile(e: Event): void {
    this.file = (e.target as HTMLInputElement).files?.[0] ?? null;
    this.errors.set([]);
  }

  run(): void {
    if (!this.file) return;
    this.busy.set(true);
    this.errors.set([]);
    this.api.importWorkbook(this.file, this.projectId() ?? undefined).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.result.set(r);
        const source = r.detected ? 'the task distribution' : 'Excel';
        this.ui.success(r.created_project ? `“${r.project.name}” created from ${source}` : `Project updated from ${source}`);
        this.imported.emit(r.project);
      },
      error: (e) => {
        this.busy.set(false);
        const list: string[] = e?.error?.errors ?? [errorMessage(e)];
        this.errors.set(list);
        this.ui.error(list.length === 1 ? list[0] : `Import failed: ${list.length} problems in the file`);
      },
    });
  }
}
