import { Routes } from '@angular/router';

import { authGuard, guestGuard } from './core/auth.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'projects' },
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./pages/login/login').then((m) => m.LoginPage) },
  { path: 'register', canActivate: [guestGuard], loadComponent: () => import('./pages/login/login').then((m) => m.LoginPage), data: { mode: 'register' } },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: 'projects', loadComponent: () => import('./pages/projects/projects').then((m) => m.ProjectsPage) },
      { path: 'account', loadComponent: () => import('./pages/account/account').then((m) => m.AccountPage) },
      {
        path: 'projects/:id',
        loadComponent: () => import('./pages/project/project-shell').then((m) => m.ProjectShell),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
          { path: 'dashboard', loadComponent: () => import('./pages/project/dashboard/dashboard').then((m) => m.DashboardPage) },
          { path: 'tasks', loadComponent: () => import('./pages/project/tasks/tasks').then((m) => m.TasksPage) },
          { path: 'sprints', loadComponent: () => import('./pages/project/sprints/sprints').then((m) => m.SprintsPage) },
          { path: 'milestones', loadComponent: () => import('./pages/project/milestones/milestones').then((m) => m.MilestonesPage) },
          { path: 'risks', loadComponent: () => import('./pages/project/risks/risks').then((m) => m.RisksPage) },
          { path: 'issues', loadComponent: () => import('./pages/project/issues/issues').then((m) => m.IssuesPage) },
          { path: 'activity', loadComponent: () => import('./pages/project/activity/activity').then((m) => m.ActivityPage) },
          { path: 'report', loadComponent: () => import('./pages/project/report/report').then((m) => m.ReportPage) },
          { path: 'team', loadComponent: () => import('./pages/project/team/team').then((m) => m.TeamPage) },
        ],
      },
    ],
  },
  { path: '**', redirectTo: 'projects' },
];
