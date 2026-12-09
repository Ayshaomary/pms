export type Role = 'owner' | 'manager' | 'developer' | 'viewer';
export type TaskStatus = 'not_started' | 'in_progress' | 'blocked' | 'done';
export type Priority = 'low' | 'medium' | 'high';
export type RiskStatus = 'open' | 'monitoring' | 'closed';
export type IssueStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type Severity = 'low' | 'medium' | 'high' | 'critical';

export interface User {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  name: string;
}

export interface UserBrief {
  id: number;
  username: string;
  name: string;
}

export interface Project {
  id: number;
  name: string;
  code: string;
  description: string;
  start_date: string | null;
  end_date: string | null;
  release_date: string | null;
  created_at: string;
  updated_at: string;
  my_role: Role | null;
  member_count: number;
  task_count: number;
  sp_total: number;
  sp_done: number;
}

export interface Member {
  id: number;
  user: UserBrief;
  /** Shown to managers and owners, and to the member themself; null for everyone else. */
  email: string | null;
  role: Role;
  joined_at: string;
}

/** A pending invitation, as project managers see it. */
export interface Invitation {
  id: number;
  user: UserBrief;
  email: string;
  role: Role;
  invited_by: UserBrief | null;
  created_at: string;
}

/** A pending invitation, as the invited user sees it. */
export interface MyInvitation {
  id: number;
  project: number;
  project_name: string;
  project_code: string;
  project_description: string;
  role: Role;
  invited_by: UserBrief | null;
  created_at: string;
}

export interface Sprint {
  id: number;
  name: string;
  order: number;
  start_date: string | null;
  end_date: string | null;
  goal: string;
  sp_total: number;
  sp_done: number;
  task_count: number;
}

export interface Milestone {
  id: number;
  name: string;
  description: string;
  due_date: string | null;
  sprint: number | null;
  sprint_name: string | null;
  is_done: boolean;
  completed_at: string | null;
  order: number;
  sp_total: number;
  sp_done: number;
  task_count: number;
}

export interface Task {
  id: number;
  code: string;
  title: string;
  description: string;
  sprint: number | null;
  sprint_name: string | null;
  milestone: number | null;
  milestone_name: string | null;
  assignee: number | null;
  assignee_detail: UserBrief | null;
  story_points: number;
  status: TaskStatus;
  percent_done: number;
  priority: Priority;
  start_date: string | null;
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  comment_count: number;
}

export interface Risk {
  id: number;
  title: string;
  description: string;
  probability: 1 | 2 | 3;
  impact: 1 | 2 | 3;
  score: number;
  status: RiskStatus;
  owner: number | null;
  owner_detail: UserBrief | null;
  mitigation: string;
  created_at: string;
  updated_at: string;
}

export interface Issue {
  id: number;
  title: string;
  description: string;
  severity: Severity;
  status: IssueStatus;
  owner: number | null;
  owner_detail: UserBrief | null;
  task: number | null;
  task_label: string | null;
  reported_by_detail: UserBrief | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Comment {
  id: number;
  task: number;
  body: string;
  author_detail: UserBrief | null;
  created_at: string;
  updated_at: string;
}

export interface ActivityItem {
  id: number;
  actor: UserBrief | null;
  verb: string;
  entity_type: string;
  entity_id: number | null;
  entity_label: string;
  changes: Record<string, unknown>;
  created_at: string;
}

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  warnings: string[];
  columns?: string[];
}

export interface WorkbookImportResult {
  project: Project;
  created_project: boolean;
  summary: Record<'sprints' | 'milestones' | 'tasks' | 'risks' | 'issues', { created: number; updated: number }>;
  warnings: string[];
  /** Set when the file wasn't a PMS workbook, e.g. "Developer task distribution (Word document)". */
  detected?: string;
  /** Developers named in a task distribution and the project member each was matched to. */
  people?: { name: string; role: string; member: string | null; tasks: number; sp: number }[];
  /** False when the importer isn't the project owner: developers were matched but tasks not assigned. */
  assigned?: boolean;
}

export interface Dashboard {
  project: Pick<Project, 'id' | 'name' | 'code' | 'description' | 'start_date' | 'end_date' | 'release_date'>;
  today: string;
  window: { start: string; end: string; days_total: number; days_elapsed: number; days_left: number } | null;
  key_figures: {
    total_sp: number;
    tasks: number;
    developers: number;
    sprints: number;
    sprints_label: string;
    release_date: string | null;
  };
  live_progress: {
    sp_done: number;
    percent_complete: number;
    earned_sp: number;
    percent_earned: number;
    tasks_done: number;
    tasks_in_progress: number;
    tasks_blocked: number;
    tasks_not_started: number;
    open_risks: number;
    open_issues: number;
    overdue_tasks: number;
  };
  workload: {
    sprints: { id: number; name: string }[];
    rows: {
      user: UserBrief;
      by_sprint: Record<string, number>;
      unscheduled: number;
      total: number;
      done: number;
      percent_of_total: number;
    }[];
    totals: { by_sprint: Record<string, number>; unscheduled: number; total: number };
    has_unscheduled: boolean;
    unassigned_sp: number;
  };
  milestones: { next_open: DashboardMilestone | null; items: DashboardMilestone[] };
  sprints: {
    id: number;
    name: string;
    start_date: string | null;
    end_date: string | null;
    task_count: number;
    sp_total: number;
    sp_done: number;
    progress: number;
    is_current: boolean;
  }[];
  current_sprint_id: number | null;
  burndown: { date: string; ideal: number; remaining: number | null }[] | null;
}

export interface DashboardMilestone {
  id: number;
  name: string;
  due_date: string | null;
  sprint_name: string | null;
  is_done: boolean;
  overdue: boolean;
  task_count: number;
  sp_total: number;
  sp_done: number;
  progress: number;
}

export interface ProjectReport {
  generated_at: string;
  generated_by: UserBrief;
  dashboard: Dashboard;
  tasks: Task[];
  open_risks: Risk[];
  open_issues: Issue[];
  /** Resolved and closed issues, most recently resolved first. */
  resolved_issues: Issue[];
  members: Member[];
}

export interface MemberSprintRow {
  id: number | null;
  name: string;
  start_date: string | null;
  end_date: string | null;
  is_current: boolean;
  task_count: number;
  sp_total: number;
  sp_done: number;
  progress: number;
}

/** One member's individual report (GET /api/projects/:id/report/member/:userId/). */
export interface MemberReport {
  generated_at: string;
  generated_by: UserBrief;
  project: { id: number; name: string; code: string; start_date: string | null; end_date: string | null; release_date: string | null };
  member: Member;
  summary: {
    today: string;
    tasks: number;
    sp_total: number;
    sp_done: number;
    percent_complete: number;
    earned_sp: number;
    percent_of_project: number;
    tasks_done: number;
    tasks_in_progress: number;
    tasks_blocked: number;
    tasks_not_started: number;
    overdue_tasks: number;
    done_with_due_date: number;
    done_on_time: number;
    sprints: MemberSprintRow[];
  };
  tasks: Task[];
  open_risks: Risk[];
  open_issues: Issue[];
  resolved_issues: Issue[];
  comments: number;
  recent_activity: ActivityItem[];
}

export type NotificationKind = 'assigned' | 'mentioned' | 'commented' | 'blocked' | 'overdue' | 'milestone_done' | 'added' | 'invited' | 'invite_accepted' | 'invite_declined';

export interface AppNotification {
  id: number;
  kind: NotificationKind;
  text: string;
  actor: UserBrief | null;
  project: number;
  project_name: string;
  task: number | null;
  milestone: number | null;
  is_read: boolean;
  created_at: string;
}
