# PMS: collaborative project tracker

A multi-user project management system modelled on the **PES PM Daily Tracker** spreadsheet.
Each user logs in, belongs to one or more projects with a role, and updates tasks (Status, % Done).
The dashboard recalculates the tracker's sections live.

- **backend/**: Django 5.2 + Django REST Framework (session auth with CSRF)
- **frontend/**: Angular 20 (standalone components, signals)

## Features

| Spreadsheet section | In the app |
|---|---|
| Key figures (Total SP, Tasks, Developers, Sprints, Release date) | Dashboard → Key figures |
| Live progress (SP done, % complete, done / in progress / blocked, open risks & issues) | Dashboard → Live progress, plus earned SP from partial % Done and overdue tasks |
| Developer workload (SP by sprint, total, % of total) | Dashboard → Developer workload, with the current sprint highlighted |
| Milestone tracker (next open milestone) | Dashboard → Milestone tracker, with SP progress for each milestone |
| Task Tracker sheet | **Task tracker**: filters, inline Status / % Done / owner edits, CSV import & export |
Aisha
The app also has a burndown chart, sprint progress, risk register (probability × impact), issue log,
comments on tasks, an activity feed of every change, and team management.

**Reports:** go to **Reports** (owners) or **My report** (everyone else). Both print on A4 portrait;
pick "Save as PDF" in the print dialog to get a PDF.

- **General project report** (owners only): header, key figures, items needing attention, burndown,
  milestones, sprints, workload, open risks and issues, an optional full task list, the team, and
  sign-off lines. Owners also open it with **Print report** on the dashboard.
- **Individual report**: one member's tasks and story points, % complete and earned SP, share of the
  project, tasks done on time, blocked and overdue work, work by sprint, risks and issues they own,
  their recent activity, and sign-off lines for the member and their reviewer. Owners can pick any
  member, or **Everyone** to print one report per member, each on its own pages. Other members can
  print only their own.

The owner chooses which sections to include and can add notes. The API refuses a general report to
anyone who isn't an owner (`/api/projects/{id}/report/`), and someone else's individual report
(`/api/projects/{id}/report/member/{user_id}/`) to anyone but an owner. Each report generated
is recorded in the activity feed.

### Automatic alerts

A bell in the top bar collects alerts. It refreshes every 30 seconds and shows a toast when something new arrives.
Clicking an alert opens the task (or milestone) it refers to. You're never alerted about your own actions, and
only current project members receive a project's alerts.

| When | Who is alerted |
|---|---|
| A task is assigned (or reassigned) to someone | the new owner |
| Someone is @mentioned in a comment (type `@` for suggestions) | the mentioned members |
| Someone comments on a task | the task's owner |
| A task becomes **Blocked** | its owner, and the project's managers and owners |
| A task is past its due date and not done | its owner, once per task and due date |
| A milestone is marked done | the whole team |
| Someone is invited to a project | that person (they accept or decline on the Projects page) |
| An invitation is accepted or declined | whoever sent it |

Overdue alerts are generated whenever someone opens their notifications, so nothing
 needs scheduling.
To have them waiting even for people who haven't opened the app, schedule
`python manage.py send_overdue_alerts` daily (cron, for example `0 7 * * *`). It's safe to run repeatedly.

### Roles

| Role | Can |
|---|---|
| Viewer | see the project's work (not teammates' emails or pending invitations), comment on tasks |
| Developer | + create / update tasks, risks and issues (but not choose a task's owner) |
| Project manager | + sprints, milestones, CSV / Excel import, invitations and members, project settings, deletes |
| Owner | + **assign tasks**, manage owners, print the project report, delete the project |

**Only the project owner assigns tasks.** That's whoever started the project, plus anyone they make
an owner. Everyone else sees a task's owner but can't set or change it, in the app or through the
API (403). When a manager imports a CSV, workbook or task distribution, the tasks are added and
updated but the Owner column is not applied (the import says so); the owner imports the same file
to assign them.

Whoever creates a project becomes its owner. Teammates register on their own; a manager then
invites them on **Team & settings** by username or email. An invited person has no access until
they **Accept** the invitation on their Projects page (or they can **Decline** it). Managers see
pending invitations on the Team page and can withdraw them.

### Excel workbook

The whole project (details, sprints, milestones, tasks, risks, issues) fits in one `.xlsx`
workbook styled like the app, with dropdowns, input hints and a live overview.

- **New project from Excel:** Projects → **Import from file** → download the blank template,
  fill it in, import it. You become the owner.
- **Update a project:** Team & settings → **Download workbook**, edit it, **Import updates**
  (managers). Rows with an ID update that record, rows without one are added, so re-importing
  never duplicates. Rows removed from the file are *not* deleted.
- Imports are all-or-nothing: on any error nothing is saved and each problem is listed with its
  sheet and row. Imported dates may be in the past (unlike the New project form); they only have
  to be in order: window start ≤ window end ≤ release date.

### Developer task distribution (Word)

The same import buttons also take a **developer task distribution** written in Word (`.docx`),
such as `PES_Developer_Task_Distribution.docx`. PMS tells a document from a workbook by its
contents, then recognises the document's parts by their table headers, so the layout doesn't
have to follow a template:

| Table in the document | What PMS takes from it |
|---|---|
| Developer \| Role \| … | the team (names and roles) |
| Sprint \| Dates \| Goal / Focus \| Milestone | sprints with dates and goals; milestones (a "Release" row becomes a milestone) |
| ID \| Task \| SP \| Sprint \| Start \| Due \| Owner \| Status \| Priority | tasks. With no Owner column, the developer named in the heading above (e.g. "Haroon Ahmed (Backend Developer)"); with no Sprint column, the sprint in the heading |
| Developer \| Tasks \| SP under a "Sprint 1 …" heading | each developer's tasks for that sprint, one per line (`E1-05 Core DB schema (8 SP)`) |
| Field \| Detail under a task heading (`E1-01  Project setup`) | the user story and acceptance criteria as the description, and the priority |

Summary, ceremony and other tables are ignored. A task listed in several tables is merged by its ID,
and dates without a year ("24 Nov") take the year of the document's start date.

- **Developers** are matched to project members by full name, username, email, or first name
  when it is unique. After importing, the dialog lists each developer and the member they
  matched. Tasks of anyone who isn't a member (or of placeholders like "Developer 01") are left
  unassigned: invite them, or put their real names in the document, and import it again.
- **Re-importing** is safe. Tasks are matched by ID, sprints by number ("Sprint 1" = "S1"),
  milestones by name. Titles, story points, sprints, owners and dates follow the document, but a
  task's Status and % Done are never reset. The document is the plan; PMS tracks the progress.
- Project dates from the document fill in only dates the project doesn't have yet. When they
  differ, the import says so and keeps the project's.

## Run locally

Requirements: Python 3.12+, Node 20+.

```bash
# Backend: http://localhost:8000
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python manage.py migrate
.venv/bin/python manage.py seed_pes          # optional demo project
.venv/bin/python manage.py createsuperuser   # optional, for /admin
.venv/bin/python manage.py runserver

# Frontend: http://localhost:4200 (open this one)
cd frontend
npm install
npx ng serve
```

`ng serve` proxies `/api` and `/admin` to Django (`frontend/proxy.conf.json`), so the browser
sees a single origin and the session cookie works without CORS.

**Demo data:** `seed_pes` creates the PES project (16 Nov – 30 Dec 2026, sprints S0–S6, 51 tasks,
278 SP, 12 risks, 6 issues). Users: `pm` (owner) and `haroon`, `godfrey`, `elia`, `daniel`
(developers). All use the password `pes-demo-2026`; change it with `--password`. Task, risk and
issue titles are placeholders. Run `seed_pes --reset` to recreate the project.

## Importing your real Task Tracker

Export the *Task Tracker* sheet as CSV, then go to **Task tracker → Import CSV** (project managers
only). The importer:

- recognises these columns in any order: ID/Code, Task/Title, Sprint, Owner, SP, Status, % Done,
  Priority, Start, Due, Milestone, Description;
- skips title rows above the header;
- updates a task when its code already exists, so you can re-import safely;
- matches Owner to project members by username, email or full name. **Add the team before
  importing.** Unknown owners are left unassigned and listed as warnings;
- creates sprints and milestones it doesn't recognise;
- reads dates as `2026-11-16`, `16/11/2026` or `16 Nov 2026`.

## Security

- **Sign-in lockout** (API and `/admin`): after 5 failed sign-ins for one account from one address,
  20 for one account from anywhere, or 50 from one address for any accounts, sign-in is refused
  for 15 minutes (HTTP 429). Unknown usernames are counted the same way, so lockout doesn't
  reveal which accounts exist. A successful sign-in clears that account's failures. To unlock an
  account early, delete its rows under **Admin → Login attempts**.
- **Rate limits** (HTTP 429): sign-in 10/min and registration 20/hour per address, password changes
  10/hour, invitations 60/hour, imports 30/hour per user. Everything else: 60/min signed out,
  600/min signed in.
- **Passwords:** at least 10 characters, not common, not all digits, not like the username.
- **Sessions:** end after 12 idle hours (`DJANGO_SESSION_HOURS`), use HttpOnly SameSite cookies,
  are HTTPS-only when `DJANGO_DEBUG` is off, and get a new key at sign-in. Sign-in and registration
  check the CSRF token too.
- **Access:** every project endpoint returns 404 to non-members and checks the member's role
  (table above) on the server. The frontend hides what a role can't do, but the API is what
  enforces it.
- **Personal data:** teammates' emails (in the team list and the workbook's Team sheet) and pending
  invitations are shown only to managers and owners. Members always see their own email.
- **Behind nginx:** set `DJANGO_TRUSTED_PROXY_COUNT=1` so limits apply to the real client address.
  Leave it at 0 when clients reach Django directly, or they could fake their address.
  `deploy/nginx.conf` also rate-limits sign-in at the edge and adds security headers.
- Before going live, run `python manage.py check --deploy` with the production environment.

## Tests

```bash
cd backend && .venv/bin/python manage.py test
cd frontend && npx ng build
```

## Production

1. Set the environment variables from `backend/.env.example`. Django reads them from the process
   environment, for example from a systemd `EnvironmentFile=`. For PostgreSQL, install
   `psycopg[binary]`.
2. Run the backend:
   ```bash
   pip install gunicorn
   python manage.py migrate
   python manage.py collectstatic
   gunicorn config.wsgi -b 127.0.0.1:8000
   ```
3. `cd frontend && npx ng build`, then serve `dist/frontend/browser` with nginx and proxy `/api`
   and `/admin` to gunicorn (example: `deploy/nginx.conf`). Keep the frontend and API on the same
   domain.

## API overview

All endpoints are under `/api/`.

- Auth: `auth/csrf/` (also returns the signed-in user or `null`), `auth/register/`, `auth/login/`,
  `auth/logout/`, `auth/me/`, `auth/password/`
- `notifications/`, `notifications/unread-count/`, `notifications/{id}/read/`, `notifications/read-all/`
- `invitations/` (your pending invitations), `invitations/{id}/accept/`, `invitations/{id}/decline/`
- `projects/`, `projects/{id}/dashboard/`, `projects/{id}/activity/`, `projects/{id}/report/` (owners)
- Excel: `projects/template/` (blank), `projects/import/` (create), `projects/{id}/workbook/`
  (GET download, POST update)
- `projects/{id}/` + `members/`, `invitations/` (managers), `sprints/`, `milestones/`, `tasks/`
  (with `export/` and `import/`), `comments/?task=`, `risks/`, `issues/`
# pms
# pms
