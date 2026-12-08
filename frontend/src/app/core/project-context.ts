import { Injectable, computed, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';

import { ApiService } from './api.service';
import { ROLE_RANK } from './labels';
import { Member, Milestone, Project, Sprint } from './models';

/**
 * State shared by every page inside /projects/:id — the project, its members,
 * sprints and milestones (used by forms and filters), and the viewer's rights.
 * Provided per project route, so it resets when switching projects.
 */
@Injectable()
export class ProjectContext {
  private api = inject(ApiService);

  readonly project = signal<Project | null>(null);
  readonly members = signal<Member[]>([]);
  readonly sprints = signal<Sprint[]>([]);
  readonly milestones = signal<Milestone[]>([]);
  readonly error = signal<string | null>(null);

  readonly id = computed(() => this.project()?.id ?? 0);
  readonly role = computed(() => this.project()?.my_role ?? 'viewer');
  readonly canEdit = computed(() => ROLE_RANK[this.role()] >= ROLE_RANK.developer);
  readonly canManage = computed(() => ROLE_RANK[this.role()] >= ROLE_RANK.manager);
  readonly isOwner = computed(() => this.role() === 'owner');
  /** Only the project owner assigns tasks (the server enforces this too). */
  readonly canAssign = this.isOwner;

  load(id: number): void {
    this.error.set(null);
    forkJoin({
      project: this.api.project(id),
      members: this.api.members(id).list(),
      sprints: this.api.sprints(id).list(),
      milestones: this.api.milestones(id).list(),
    }).subscribe({
      next: (r) => {
        this.project.set(r.project);
        this.members.set(r.members);
        this.sprints.set(r.sprints);
        this.milestones.set(r.milestones);
      },
      error: (e) => this.error.set(e.status === 404 ? 'Project not found, or you are not a member.' : 'Could not load project.'),
    });
  }

  reloadProject(): void {
    this.api.project(this.id()).subscribe((p) => this.project.set(p));
  }
  reloadMembers(): void {
    this.api.members(this.id()).list().subscribe((m) => this.members.set(m));
  }
  reloadSprints(): void {
    this.api.sprints(this.id()).list().subscribe((s) => this.sprints.set(s));
  }
  reloadMilestones(): void {
    this.api.milestones(this.id()).list().subscribe((m) => this.milestones.set(m));
  }
}
