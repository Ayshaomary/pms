import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  ActivityItem, AppNotification, Comment, Dashboard, MemberReport, ProjectReport, ImportResult, Invitation, WorkbookImportResult, Issue, Member, MyInvitation, Milestone, Project, Risk, Sprint, Task,
} from './models';

type Query = Record<string, string | number | null | undefined>;

function params(q?: Query): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(q ?? {})) {
    if (v !== null && v !== undefined && v !== '') p = p.set(k, String(v));
  }
  return p;
}

/** A CRUD client for one project-scoped resource, e.g. /api/projects/1/tasks/. */
export class Resource<T extends { id: number }> {
  constructor(private http: HttpClient, private base: string) {}
  list(q?: Query): Observable<T[]> {
    return this.http.get<T[]>(this.base, { params: params(q) });
  }
  create(body: Partial<T> | Record<string, unknown>): Observable<T> {
    return this.http.post<T>(this.base, body);
  }
  update(id: number, body: Partial<T> | Record<string, unknown>): Observable<T> {
    return this.http.patch<T>(`${this.base}${id}/`, body);
  }
  remove(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}${id}/`);
  }
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  // Projects
  projects(): Observable<Project[]> {
    return this.http.get<Project[]>('/api/projects/');
  }
  project(id: number): Observable<Project> {
    return this.http.get<Project>(`/api/projects/${id}/`);
  }
  createProject(body: Partial<Project>): Observable<Project> {
    return this.http.post<Project>('/api/projects/', body);
  }
  updateProject(id: number, body: Partial<Project>): Observable<Project> {
    return this.http.patch<Project>(`/api/projects/${id}/`, body);
  }
  deleteProject(id: number): Observable<void> {
    return this.http.delete<void>(`/api/projects/${id}/`);
  }
  // Excel workbook: blank template, export, and import (create or update)
  projectTemplateUrl(): string {
    return '/api/projects/template/';
  }
  workbookUrl(id: number): string {
    return `/api/projects/${id}/workbook/`;
  }
  importWorkbook(file: File, projectId?: number): Observable<WorkbookImportResult> {
    const form = new FormData();
    form.append('file', file);
    const url = projectId ? this.workbookUrl(projectId) : '/api/projects/import/';
    return this.http.post<WorkbookImportResult>(url, form);
  }
  dashboard(id: number): Observable<Dashboard> {
    return this.http.get<Dashboard>(`/api/projects/${id}/dashboard/`);
  }
  memberReport(id: number, userId: number): Observable<MemberReport> {
    return this.http.get<MemberReport>(`/api/projects/${id}/report/member/${userId}/`);
  }
  report(id: number): Observable<ProjectReport> {
    return this.http.get<ProjectReport>(`/api/projects/${id}/report/`);
  }
  activity(id: number, limit = 30, before?: number): Observable<ActivityItem[]> {
    return this.http.get<ActivityItem[]>(`/api/projects/${id}/activity/`, { params: params({ limit, before }) });
  }

  // The current user's pending invitations
  myInvitations(): Observable<MyInvitation[]> {
    return this.http.get<MyInvitation[]>('/api/invitations/');
  }
  acceptInvitation(id: number): Observable<Project> {
    return this.http.post<Project>(`/api/invitations/${id}/accept/`, {});
  }
  declineInvitation(id: number): Observable<void> {
    return this.http.post<void>(`/api/invitations/${id}/decline/`, {});
  }

  // Notifications (only ever the current user's)
  notifications(limit = 20): Observable<{ unread: number; results: AppNotification[] }> {
    return this.http.get<{ unread: number; results: AppNotification[] }>('/api/notifications/', { params: params({ limit }) });
  }
  unreadCount(): Observable<{ unread: number; latest: AppNotification | null }> {
    return this.http.get<{ unread: number; latest: AppNotification | null }>('/api/notifications/unread-count/');
  }
  markRead(id: number): Observable<void> {
    return this.http.post<void>(`/api/notifications/${id}/read/`, {});
  }
  markAllRead(): Observable<void> {
    return this.http.post<void>('/api/notifications/read-all/', {});
  }

  // Project-scoped resources
  members(pid: number) {
    return new Resource<Member>(this.http, `/api/projects/${pid}/members/`);
  }
  invitations(pid: number) {
    return new Resource<Invitation>(this.http, `/api/projects/${pid}/invitations/`);
  }
  sprints(pid: number) {
    return new Resource<Sprint>(this.http, `/api/projects/${pid}/sprints/`);
  }
  milestones(pid: number) {
    return new Resource<Milestone>(this.http, `/api/projects/${pid}/milestones/`);
  }
  tasks(pid: number) {
    return new Resource<Task>(this.http, `/api/projects/${pid}/tasks/`);
  }
  comments(pid: number) {
    return new Resource<Comment>(this.http, `/api/projects/${pid}/comments/`);
  }
  risks(pid: number) {
    return new Resource<Risk>(this.http, `/api/projects/${pid}/risks/`);
  }
  issues(pid: number) {
    return new Resource<Issue>(this.http, `/api/projects/${pid}/issues/`);
  }

  importTasks(pid: number, file: File): Observable<ImportResult> {
    const form = new FormData();
    form.append('file', file);
    return this.http.post<ImportResult>(`/api/projects/${pid}/tasks/import/`, form);
  }
  exportTasksUrl(pid: number): string {
    return `/api/projects/${pid}/tasks/export/`;
  }
}
