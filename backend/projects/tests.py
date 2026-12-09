from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from .models import Membership, Project, Task

User = get_user_model()


class AuthFlowTests(TestCase):
    def test_register_login_me_logout_with_csrf(self):
        c = APIClient(enforce_csrf_checks=True)
        c.get("/api/auth/csrf/")
        token = c.cookies["csrftoken"].value
        r = c.post("/api/auth/register/", {"username": "amina", "email": "amina@example.com",
                                           "password": "Str0ng-pass-99"}, format="json",
                   HTTP_X_CSRFTOKEN=token)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(c.get("/api/auth/me/").json()["username"], "amina")

        # Authenticated writes without the CSRF header are rejected.
        self.assertEqual(c.post("/api/projects/", {"name": "X"}, format="json").status_code, 403)
        token = c.cookies["csrftoken"].value
        self.assertEqual(c.post("/api/projects/", {"name": "X"}, format="json",
                                HTTP_X_CSRFTOKEN=token).status_code, 201)

        c.post("/api/auth/logout/", HTTP_X_CSRFTOKEN=token)
        self.assertEqual(c.get("/api/auth/me/").status_code, 403)

    def test_login_with_email(self):
        User.objects.create_user("bob", "bob@example.com", "Str0ng-pass-99")
        r = APIClient().post("/api/auth/login/", {"username": "BOB@example.com", "password": "Str0ng-pass-99"},
                             format="json")
        self.assertEqual(r.status_code, 200)


class ProjectTestBase(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user("owner", "o@example.com", "pw")
        self.dev = User.objects.create_user("dev", "d@example.com", "pw")
        self.viewer = User.objects.create_user("viewer", "v@example.com", "pw")
        self.outsider = User.objects.create_user("outsider", "x@example.com", "pw")
        self.client_for = {}
        c = self.api(self.owner)
        self.pid = c.post("/api/projects/", {"name": "PES", "code": "PES"}, format="json").json()["id"]
        self.join(self.dev, "dev", "developer")
        self.join(self.viewer, "v@example.com", "viewer")

    def join(self, user, identifier, role):
        """Invite `user` as the owner, then accept as `user`."""
        r = self.api(self.owner).post(f"/api/projects/{self.pid}/invitations/",
                                      {"identifier": identifier, "role": role}, format="json")
        assert r.status_code == 201, r.content
        r = self.api(user).post(f"/api/invitations/{r.json()['id']}/accept/")
        assert r.status_code == 200, r.content

    def api(self, user):
        c = APIClient()
        c.force_authenticate(user)
        return c

    def url(self, path=""):
        return f"/api/projects/{self.pid}/{path}"


class PermissionTests(ProjectTestBase):
    def test_creator_is_owner_and_members_listed(self):
        project = Project.objects.get(pk=self.pid)
        self.assertEqual(Membership.objects.get(project=project, user=self.owner).role, "owner")
        self.assertEqual(len(self.api(self.dev).get(self.url("members/")).json()), 3)

    def test_outsider_cannot_see_project(self):
        c = self.api(self.outsider)
        self.assertEqual(c.get("/api/projects/").json(), [])
        self.assertEqual(c.get(self.url("dashboard/")).status_code, 404)
        self.assertEqual(c.get(self.url("tasks/")).status_code, 404)

    def test_viewer_reads_and_comments_but_cannot_edit(self):
        task = self.api(self.dev).post(self.url("tasks/"), {"title": "T", "story_points": 3}, format="json").json()
        v = self.api(self.viewer)
        self.assertEqual(v.get(self.url("tasks/")).status_code, 200)
        self.assertEqual(v.post(self.url("tasks/"), {"title": "nope"}, format="json").status_code, 403)
        self.assertEqual(v.patch(self.url(f"tasks/{task['id']}/"), {"status": "done"}, format="json").status_code, 403)
        self.assertEqual(v.post(self.url("comments/"), {"task": task["id"], "body": "hi"}, format="json").status_code, 201)

    def test_developer_cannot_manage_sprints_or_members(self):
        d = self.api(self.dev)
        self.assertEqual(d.post(self.url("sprints/"), {"name": "S1"}, format="json").status_code, 403)
        self.assertEqual(d.post(self.url("invitations/"), {"identifier": "outsider"}, format="json").status_code, 403)

    def test_report_is_owner_only(self):
        self.api(self.dev).post(self.url("tasks/"), {"title": "T", "story_points": 3}, format="json")
        r = self.api(self.owner).get(self.url("report/"))
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["dashboard"]["key_figures"]["total_sp"], 3)
        self.assertEqual(len(body["tasks"]), 1)
        self.assertEqual(len(body["members"]), 3)
        self.assertEqual(body["generated_by"]["username"], "owner")

        manager = User.objects.create_user("mgr", "m@example.com", "pw")
        Membership.objects.create(project_id=self.pid, user=manager, role="manager")
        self.assertEqual(self.api(manager).get(self.url("report/")).status_code, 403)
        self.assertEqual(self.api(self.dev).get(self.url("report/")).status_code, 403)
        self.assertEqual(self.api(self.viewer).get(self.url("report/")).status_code, 403)
        self.assertEqual(self.api(self.outsider).get(self.url("report/")).status_code, 404)

    def test_assignee_must_be_member(self):
        r = self.api(self.owner).post(self.url("tasks/"), {"title": "T", "assignee": self.outsider.id}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_last_owner_cannot_leave(self):
        c = self.api(self.owner)
        mid = Membership.objects.get(project_id=self.pid, user=self.owner).id
        self.assertEqual(c.delete(self.url(f"members/{mid}/")).status_code, 400)
        self.assertEqual(c.patch(self.url(f"members/{mid}/"), {"role": "manager"}, format="json").status_code, 400)


class TaskTests(ProjectTestBase):
    def test_done_sets_percent_and_logs_activity(self):
        c = self.api(self.dev)
        t = c.post(self.url("tasks/"), {"title": "T", "story_points": 5}, format="json").json()
        r = c.patch(self.url(f"tasks/{t['id']}/"), {"status": "done"}, format="json").json()
        self.assertEqual(r["percent_done"], 100)
        self.assertIsNotNone(r["completed_at"])
        r = c.patch(self.url(f"tasks/{t['id']}/"), {"status": "in_progress"}, format="json").json()
        self.assertEqual(r["percent_done"], 99)
        self.assertIsNone(r["completed_at"])
        # 100% without a status marks done
        r = c.patch(self.url(f"tasks/{t['id']}/"), {"percent_done": 100}, format="json").json()
        self.assertEqual(r["status"], "done")
        feed = c.get(self.url("activity/")).json()
        self.assertEqual(feed[0]["verb"], "updated")
        self.assertIn("status", feed[0]["changes"])

    def test_import_csv_with_title_rows(self):
        csv_text = (
            "PES TASK TRACKER,,,,,,\n"
            ",,,,,,\n"
            "ID,Task,Sprint,Owner,SP,Status,% Done\n"
            "FR-1.1,Login page,S1,dev,5,In Progress,40%\n"
            "FR-1.2,Signup page,S1,Ghost,3,Done,\n"
            ",,,,,,\n"
        )
        c = self.api(self.owner)
        upload = SimpleUploadedFile("t.csv", csv_text.encode(), content_type="text/csv")
        r = c.post(self.url("tasks/import/"), {"file": upload}, format="multipart").json()
        self.assertEqual((r["created"], r["updated"]), (2, 0))
        self.assertEqual(len(r["warnings"]), 1)  # Ghost isn't a member
        t = Task.objects.get(project_id=self.pid, code="FR-1.1")
        self.assertEqual((t.assignee, t.percent_done, t.status, t.sprint.name), (self.dev, 40, "in_progress", "S1"))
        self.assertEqual(Task.objects.get(code="FR-1.2").status, "done")

        # Re-import updates by code
        upload = SimpleUploadedFile("t.csv", csv_text.replace("40%", "60%").encode(), content_type="text/csv")
        r = c.post(self.url("tasks/import/"), {"file": upload}, format="multipart").json()
        self.assertEqual((r["created"], r["updated"]), (0, 2))
        self.assertEqual(Task.objects.get(code="FR-1.1").percent_done, 60)

        export = c.get(self.url("tasks/export/"))
        self.assertIn("FR-1.1,Login page,S1,dev,5,In progress,60", export.content.decode())


class TaskAssignmentTests(ProjectTestBase):
    """Only the project owner (whoever started it, or anyone they make an owner) assigns tasks."""

    def setUp(self):
        super().setUp()
        self.manager = User.objects.create_user("mgr", "m@example.com", "pw")
        Membership.objects.create(project_id=self.pid, user=self.manager, role="manager")

    def test_only_the_owner_sets_or_changes_a_tasks_owner(self):
        for user in (self.dev, self.manager):
            r = self.api(user).post(self.url("tasks/"), {"title": "Mine", "assignee": user.id}, format="json")
            self.assertEqual(r.status_code, 403)
            self.assertEqual(r.json()["detail"], "Only the project owner can assign tasks.")
        dev = self.api(self.dev)
        t = dev.post(self.url("tasks/"), {"title": "Unassigned", "assignee": None}, format="json").json()
        self.assertIsNone(t["assignee"])
        r = dev.patch(self.url(f"tasks/{t['id']}/"), {"assignee": self.dev.id}, format="json")
        self.assertEqual(r.status_code, 403)

        r = self.api(self.owner).patch(self.url(f"tasks/{t['id']}/"), {"assignee": self.dev.id}, format="json")
        self.assertEqual(r.json()["assignee"], self.dev.id)
        # Others still update the task; re-sending its current owner (as the task panel does) is fine.
        r = dev.put(self.url(f"tasks/{t['id']}/"), {"title": "Renamed", "assignee": self.dev.id, "status": "in_progress"},
                    format="json")
        self.assertEqual(r.status_code, 200, r.content)
        r = self.api(self.manager).patch(self.url(f"tasks/{t['id']}/"), {"assignee": None}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(Task.objects.get(pk=t["id"]).assignee, self.dev)

    def test_csv_and_workbook_imports_by_a_manager_do_not_assign(self):
        import io
        from openpyxl import load_workbook
        mgr = self.api(self.manager)
        upload = SimpleUploadedFile("t.csv", b"ID,Task,Owner\nFR-1,Login,dev\n", content_type="text/csv")
        r = mgr.post(self.url("tasks/import/"), {"file": upload}, format="multipart").json()
        self.assertEqual(r["created"], 1)
        self.assertIn("Only the project owner can assign tasks", r["warnings"][0])
        self.assertIsNone(Task.objects.get(code="FR-1").assignee)

        Task.objects.filter(code="FR-1").update(assignee=self.dev)

        def reimport(wb):
            buf = io.BytesIO()
            wb.save(buf)
            r = mgr.post(self.url("workbook/"), {"file": SimpleUploadedFile("w.xlsx", buf.getvalue())},
                         format="multipart")
            self.assertEqual(r.status_code, 200, r.content)
            return r.json()["warnings"]

        wb = load_workbook(io.BytesIO(mgr.get(self.url("workbook/")).content))
        self.assertFalse(any("owner can assign" in w for w in reimport(wb)))  # owners unchanged: no warning
        wb["Tasks"].cell(row=5, column=7).value = "owner"  # Owner column of FR-1
        self.assertIn("Only the project owner can assign tasks", reimport(wb)[0])
        self.assertEqual(Task.objects.get(code="FR-1").assignee, self.dev)


class SeedDashboardTests(TestCase):
    def test_seed_matches_tracker_key_figures(self):
        call_command("seed_pes", password="x", stdout=open("/dev/null", "w"))
        pm = User.objects.get(username="pm")
        c = APIClient()
        c.force_authenticate(pm)
        pid = Project.objects.get(code="PES").id
        d = c.get(f"/api/projects/{pid}/dashboard/").json()

        kf = d["key_figures"]
        self.assertEqual((kf["total_sp"], kf["tasks"], kf["developers"], kf["sprints_label"], kf["release_date"]),
                         (278, 51, 4, "7 (incl. S0)", "2026-12-30"))
        lp = d["live_progress"]
        self.assertEqual((lp["sp_done"], lp["percent_complete"], lp["open_risks"], lp["open_issues"]), (0, 0.0, 12, 6))

        wl = d["workload"]
        self.assertEqual(sum(r["total"] for r in wl["rows"]), 278)
        self.assertAlmostEqual(sum(r["percent_of_total"] for r in wl["rows"]), 100.0, delta=0.2)
        for row in wl["rows"]:
            self.assertEqual(sum(row["by_sprint"].values()), row["total"])
        self.assertEqual(d["milestones"]["next_open"]["name"], "Sprint 0 setup complete")
        self.assertEqual(len(d["burndown"]), 45)

        # Completing a task moves live progress.
        task = Task.objects.filter(project_id=pid).first()
        dev = task.assignee
        dc = APIClient()
        dc.force_authenticate(dev)
        dc.patch(f"/api/projects/{pid}/tasks/{task.id}/", {"status": "done"}, format="json")
        d = c.get(f"/api/projects/{pid}/dashboard/").json()
        self.assertEqual(d["live_progress"]["sp_done"], task.story_points)
        self.assertEqual(d["live_progress"]["tasks_done"], 1)


class OrderingAndLabelTests(ProjectTestBase):
    def test_tasks_sorted_by_sprint_and_issue_without_task(self):
        c = self.api(self.owner)
        s1 = c.post(self.url("sprints/"), {"name": "S1", "order": 1}, format="json").json()["id"]
        s0 = c.post(self.url("sprints/"), {"name": "S0", "order": 0}, format="json").json()["id"]
        c.post(self.url("tasks/"), {"title": "late", "sprint": s1}, format="json")
        c.post(self.url("tasks/"), {"title": "early", "sprint": s0}, format="json")
        self.assertEqual([t["title"] for t in c.get(self.url("tasks/")).json()], ["early", "late"])
        self.assertEqual([t["title"] for t in c.get(self.url("report/")).json()["tasks"]], ["early", "late"])

        c.post(self.url("issues/"), {"title": "No task"}, format="json")
        self.assertIsNone(c.get(self.url("issues/")).json()[0]["task_label"])


class InvitationTests(ProjectTestBase):
    def invite(self, identifier="outsider", role="developer", by=None):
        return self.api(by or self.owner).post(self.url("invitations/"), {"identifier": identifier, "role": role},
                                               format="json")

    def test_invitee_has_no_access_until_accepting(self):
        inv = self.invite().json()
        out = self.api(self.outsider)
        self.assertEqual(out.get(self.url()).status_code, 404)
        self.assertEqual(out.get("/api/projects/").json(), [])
        mine = out.get("/api/invitations/").json()
        self.assertEqual([(i["project_name"], i["role"]) for i in mine], [("PES", "developer")])

        r = out.post(f"/api/invitations/{inv['id']}/accept/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["my_role"], "developer")
        self.assertEqual(out.get(self.url()).status_code, 200)
        self.assertEqual(out.get("/api/invitations/").json(), [])
        self.assertTrue(Membership.objects.filter(project_id=self.pid, user=self.outsider, role="developer").exists())

    def test_decline_removes_invitation_without_joining(self):
        inv = self.invite().json()
        out = self.api(self.outsider)
        self.assertEqual(out.post(f"/api/invitations/{inv['id']}/decline/").status_code, 204)
        self.assertEqual(out.get("/api/invitations/").json(), [])
        self.assertEqual(out.get(self.url()).status_code, 404)
        self.assertFalse(Membership.objects.filter(project_id=self.pid, user=self.outsider).exists())
        self.assertEqual(self.invite().status_code, 201)  # can be invited again

    def test_only_invitee_can_answer(self):
        inv = self.invite().json()
        self.assertEqual(self.api(self.dev).post(f"/api/invitations/{inv['id']}/accept/").status_code, 404)
        self.assertEqual(self.api(self.owner).post(f"/api/invitations/{inv['id']}/decline/").status_code, 404)

    def test_invite_validation(self):
        self.assertEqual(self.invite("dev").status_code, 400)          # already a member
        self.assertEqual(self.invite().status_code, 201)
        self.assertEqual(self.invite().status_code, 400)               # already invited
        self.assertEqual(self.invite("nobody").status_code, 400)

    def test_managers_list_and_withdraw(self):
        inv = self.invite().json()
        self.assertEqual(len(self.api(self.owner).get(self.url("invitations/")).json()), 1)
        self.assertEqual(self.api(self.dev).delete(self.url(f"invitations/{inv['id']}/")).status_code, 403)
        self.assertEqual(self.api(self.owner).delete(self.url(f"invitations/{inv['id']}/")).status_code, 204)
        self.assertEqual(self.api(self.outsider).get("/api/invitations/").json(), [])
        self.assertEqual(self.api(self.outsider).post(f"/api/invitations/{inv['id']}/accept/").status_code, 404)

    def test_members_cannot_be_added_directly(self):
        r = self.api(self.owner).post(self.url("members/"), {"identifier": "outsider"}, format="json")
        self.assertEqual(r.status_code, 405)


class ProjectDateRuleTests(TestCase):
    def setUp(self):
        self.c = APIClient()
        self.c.force_authenticate(User.objects.create_user("pm", "pm@example.com", "pw"))

    def create(self, **dates):
        from datetime import date, timedelta
        today = date.today()
        body = {"name": "P", **{k: (today + timedelta(days=v)).isoformat() for k, v in dates.items()}}
        return self.c.post("/api/projects/", body, format="json")

    def test_valid_dates(self):
        self.assertEqual(self.create(start_date=0, end_date=10, release_date=10).status_code, 201)
        self.assertEqual(self.create(start_date=1, end_date=5, release_date=20).status_code, 201)
        self.assertEqual(self.create().status_code, 201)  # dates are optional

    def test_release_must_be_future(self):
        for d in (0, -1):
            r = self.create(release_date=d)
            self.assertEqual(r.status_code, 400)
            self.assertIn("release_date", r.json())

    def test_window_start_today_or_later_and_not_past_end_or_release(self):
        self.assertIn("start_date", self.create(start_date=-1).json())
        self.assertIn("start_date", self.create(start_date=5, end_date=3).json())
        self.assertIn("start_date", self.create(start_date=5, release_date=3).json())

    def test_window_end_future_and_not_past_release(self):
        self.assertIn("end_date", self.create(end_date=0).json())
        self.assertIn("end_date", self.create(end_date=10, release_date=5).json())

    def test_editing_existing_project_allows_past_start(self):
        from datetime import date, timedelta
        p = self.create(start_date=0, end_date=10, release_date=12).json()
        Project.objects.filter(pk=p["id"]).update(start_date=date.today() - timedelta(days=30))
        r = self.c.patch(f"/api/projects/{p['id']}/", {"name": "Renamed"}, format="json")
        self.assertEqual(r.status_code, 200)
        r = self.c.patch(f"/api/projects/{p['id']}/", {"end_date": (date.today() + timedelta(days=20)).isoformat()},
                         format="json")
        self.assertIn("end_date", r.json())  # still can't pass the release date


class WorkbookTests(ProjectTestBase):
    def xlsx(self, wb, name="p.xlsx"):
        import io
        buf = io.BytesIO()
        wb.save(buf)
        return SimpleUploadedFile(name, buf.getvalue())

    def load(self, resp):
        import io
        from openpyxl import load_workbook
        self.assertEqual(resp.status_code, 200)
        return load_workbook(io.BytesIO(resp.content))

    def set_project(self, wb, **values):
        labels = {"name": "Name", "code": "Code", "start_date": "Window start", "end_date": "Window end",
                  "release_date": "Release date"}
        ws = wb["Project"]
        for row in ws.iter_rows(min_row=2):
            for attr, label in labels.items():
                if str(row[0].value or "").rstrip(" *") == label and attr in values:
                    row[1].value = values[attr]

    def test_template_creates_new_project(self):
        from datetime import date, timedelta
        c = self.api(self.dev)
        wb = self.load(c.get("/api/projects/template/"))
        self.assertEqual(wb.sheetnames, ["Start here", "Project", "Sprints", "Milestones", "Tasks", "Risks",
                                         "Issues", "Team"])
        today = date.today()
        self.set_project(wb, name="From Excel", code="FX", start_date=today, end_date=today + timedelta(days=30),
                         release_date=today + timedelta(days=40))
        wb["Sprints"].append([None, "S1", 1, today, today + timedelta(days=14), "Build"])
        wb["Milestones"].append([None, "MVP", today + timedelta(days=20), "S1", "No", ""])
        wb["Tasks"].append([None, "FR-1", "Login", "", "S1", "MVP", "dev", 3, "In progress", 40, "High", None, None])
        wb["Tasks"].append([None, None, "Logout", "", "S2", None, "ghost", 1, None, None, None, None, None])
        wb["Risks"].append([None, "Scope creep", "", "High", "Medium", "Open", "dev", "Freeze scope"])
        wb["Issues"].append([None, "Crash on login", "", "Critical", "Open", None, "FR-1"])

        r = c.post("/api/projects/import/", {"file": self.xlsx(wb)}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        body = r.json()
        self.assertEqual(body["project"]["my_role"], "owner")
        self.assertEqual(body["summary"]["tasks"], {"created": 2, "updated": 0})
        self.assertEqual(body["summary"]["sprints"]["created"], 2)  # S1 + S2 referenced by a task
        self.assertTrue(any("ghost" in w for w in body["warnings"]))

        p = Project.objects.get(pk=body["project"]["id"])
        t = p.tasks.get(code="FR-1")
        self.assertEqual((t.assignee, t.status, t.percent_done, t.priority, t.sprint.name, t.milestone.name),
                         (self.dev, "in_progress", 40, "high", "S1", "MVP"))
        self.assertEqual(p.risks.get().probability, 3)
        self.assertEqual(p.issues.get().task, t)

    def test_export_edit_reimport_updates_project(self):
        c = self.api(self.owner)
        c.post(self.url("tasks/"), {"title": "Old title", "code": "FR-9"}, format="json")
        wb = self.load(c.get(self.url("workbook/")))
        ws = wb["Tasks"]
        self.assertEqual(ws.cell(row=5, column=2).value, "FR-9")  # rows 1-3 banner, 4 header
        ws.cell(row=5, column=3).value = "New title"
        ws.cell(row=5, column=9).value = "Done"
        ws.append([None, None, "Brand new", "", None, None, None, 2, None, None, None, None, None])
        self.set_project(wb, name="PES renamed")

        r = c.post(self.url("workbook/"), {"file": self.xlsx(wb)}, format="multipart")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["summary"]["tasks"], {"created": 1, "updated": 1})
        t = Task.objects.get(project_id=self.pid, code="FR-9")
        self.assertEqual((t.title, t.status, t.percent_done), ("New title", "done", 100))
        self.assertEqual(Project.objects.get(pk=self.pid).name, "PES renamed")

        # Importing the same file again changes nothing new (no duplicates).
        wb = self.load(c.get(self.url("workbook/")))
        r = c.post(self.url("workbook/"), {"file": self.xlsx(wb)}, format="multipart")
        self.assertEqual(r.json()["summary"]["tasks"], {"created": 0, "updated": 2})
        self.assertEqual(Task.objects.filter(project_id=self.pid).count(), 2)

    def test_import_ignores_today_for_new_project_dates(self):
        from datetime import date, timedelta
        c = self.api(self.dev)
        wb = self.load(c.get("/api/projects/template/"))
        past = date.today() - timedelta(days=60)
        self.set_project(wb, name="Old plan", start_date=past, end_date=past + timedelta(days=20),
                         release_date=past + timedelta(days=30))
        r = c.post("/api/projects/import/", {"file": self.xlsx(wb)}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        p = Project.objects.get(name="Old plan")
        self.assertEqual((p.start_date, p.release_date), (past, past + timedelta(days=30)))

        # The New project form still requires a forward-looking plan.
        r = c.post("/api/projects/", {"name": "Form", "release_date": past.isoformat()}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_errors_import_nothing(self):
        from datetime import date, timedelta
        c = self.api(self.owner)
        wb = self.load(c.get("/api/projects/template/"))
        self.set_project(wb, name="Bad", start_date=date.today() + timedelta(days=10),
                         release_date=date.today() + timedelta(days=5))
        wb["Tasks"].append([None, None, "Task", "", None, None, None, None, None, None, None, None, None])
        r = c.post("/api/projects/import/", {"file": self.xlsx(wb)}, format="multipart")
        self.assertEqual(r.status_code, 400)
        self.assertIn("release date", " ".join(r.json()["errors"]))
        self.assertFalse(Project.objects.filter(name="Bad").exists())

        wb = self.load(c.get(self.url("workbook/")))
        wb["Tasks"].append([None, None, "Should roll back", "", None, None, None, None, None, None, None,
                            "not a date", None])
        r = c.post(self.url("workbook/"), {"file": self.xlsx(wb)}, format="multipart")
        self.assertEqual(r.status_code, 400)
        self.assertFalse(Task.objects.filter(title="Should roll back").exists())

        bad = SimpleUploadedFile("x.xlsx", b"not excel")
        self.assertEqual(c.post("/api/projects/import/", {"file": bad}, format="multipart").status_code, 400)

    def test_permissions(self):
        self.assertEqual(self.api(self.viewer).get(self.url("workbook/")).status_code, 200)
        wb = self.load(self.api(self.viewer).get(self.url("workbook/")))
        r = self.api(self.dev).post(self.url("workbook/"), {"file": self.xlsx(wb)}, format="multipart")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.api(self.outsider).get(self.url("workbook/")).status_code, 404)

    def test_typing_into_formatted_blank_rows(self):
        from datetime import date, timedelta
        c = self.api(self.owner)
        wb = self.load(c.get("/api/projects/template/"))
        self.set_project(wb, name="Typed", release_date=date.today() + timedelta(days=9))
        ws = wb["Tasks"]
        ws["C5"], ws["I5"], ws["G5"] = "First task", "Blocked", "owner"
        ws["C6"] = "Second task"
        r = c.post("/api/projects/import/", {"file": self.xlsx(wb)}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        p = Project.objects.get(name="Typed")
        self.assertEqual(sorted(p.tasks.values_list("title", "status")),
                         [("First task", "blocked"), ("Second task", "not_started")])


def make_docx(*blocks):
    """A minimal .docx. Blocks: ("title" | "h1" | "h2" | "h3" | "p", text) or ("table", rows); a table cell
    is a string or a list of lines (separate paragraphs, as Word stores them)."""
    import io
    import zipfile
    from xml.sax.saxutils import escape

    styles = {"title": "Title", "h1": "Heading1", "h2": "Heading2", "h3": "Heading3", "p": None}

    def para(text, style=None):
        ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
        return f'<w:p>{ppr}<w:r><w:t xml:space="preserve">{escape(str(text))}</w:t></w:r></w:p>'

    body = []
    for kind, content in blocks:
        if kind == "table":
            rows = "".join(
                "<w:tr>" + "".join("<w:tc>" + "".join(para(line) for line in (c if isinstance(c, list) else [c]))
                                   + "</w:tc>" for c in row) + "</w:tr>" for row in content)
            body.append(f"<w:tbl>{rows}</w:tbl>")
        else:
            body.append(para(content, styles[kind]))
    xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w='
           '"http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + "".join(body)
           + "</w:body></w:document>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", xml)
    return SimpleUploadedFile("Developer_Task_Distribution.docx", buf.getvalue())


class DistributionImportTests(ProjectTestBase):
    TASK_HEAD = ["ID", "Task", "SP", "Sprint", "Due", "Status"]

    def setUp(self):
        super().setUp()
        self.dev.first_name, self.dev.last_name = "Dana", "Lee"
        self.dev.save()

    def named_doc(self, e105_sp=8):
        """Layout with real names: team table, sprint schedule, sprint tables, then a table per developer."""
        return make_docx(
            ("title", "PES Developer Task Distribution"),
            ("p", "Start date: Monday 16 November 2026. Release date: Wednesday 30 December 2026."),
            ("h1", "1. Team"),
            ("table", [["Developer", "Role", "Main areas"], ["Dana Lee", "Backend Developer", "Database"],
                       ["Ghost Writer", "Frontend Developer", "Screens"]]),
            ("h1", "2. Sprint schedule"),
            ("table", [["Sprint", "Dates", "Focus"], ["Sprint 1", "18 Nov – 24 Nov", "Login, database"],
                       ["Sprint 2", "25 Nov – 1 Dec", "Search"], ["Release", "30 Dec", "Deployment"]]),
            ("h2", "Sprint 1 (18 Nov – 24 Nov)"),
            ("table", [["Developer", "Tasks", "SP"], ["Dana Lee", ["E1-05 Core DB schema", "E1-06 Audit log"], 13],
                       ["Total", "", 13]]),
            ("h1", "4. Tasks per developer"),
            ("h2", "Dana Lee (Backend Developer)"),
            ("table", [self.TASK_HEAD, ["E1-05", "Core DB schema", e105_sp, "Sprint 1", "24 Nov", "Not started"],
                       ["E1-06", "Audit log", 5, "Sprint 1", "24 Nov", "In progress"],
                       ["Total", "2 tasks", 13, "", "", ""]]),
            ("h2", "Ghost Writer (Frontend Developer)"),
            ("table", [self.TASK_HEAD, ["E2-01", "Profile screen", 3, "Sprint 2", "1 Dec", "Not started"]]),
            ("h1", "5. Summary"),
            ("table", [["Developer", "S1", "S2", "Total SP"], ["Dana Lee", 13, "-", 13]]),
        )

    def test_named_layout_assigns_developers_and_matches_sprints_by_number(self):
        from datetime import date
        c = self.api(self.owner)
        s1 = c.post(self.url("sprints/"), {"name": "S1", "order": 1}, format="json").json()["id"]

        r = c.post(self.url("workbook/"), {"file": self.named_doc()}, format="multipart")
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertEqual(body["detected"], "Developer task distribution (Word document)")
        self.assertEqual(body["summary"]["tasks"], {"created": 3, "updated": 0})
        self.assertEqual(body["summary"]["sprints"], {"created": 1, "updated": 1})  # S1 matched "Sprint 1"
        self.assertEqual([(p["name"], p["member"], p["tasks"], p["sp"]) for p in body["people"]],
                         [("Dana Lee", "dev", 2, 13), ("Ghost Writer", None, 1, 3)])
        self.assertIn("Ghost Writer (1 task, 3 SP)", body["warnings"][0])

        t = Task.objects.get(project_id=self.pid, code="E1-05")
        self.assertEqual((t.title, t.assignee, t.story_points, t.sprint_id, t.due_date),
                         ("Core DB schema", self.dev, 8, s1, date(2026, 11, 24)))
        self.assertEqual(t.sprint.start_date, date(2026, 11, 18))
        self.assertEqual(t.sprint.goal, "Login, database")
        self.assertEqual(Task.objects.get(code="E1-06").status, "in_progress")
        self.assertIsNone(Task.objects.get(code="E2-01").assignee)
        self.assertEqual(Task.objects.get(code="E2-01").sprint.name, "S2")
        project = Project.objects.get(pk=self.pid)
        self.assertEqual((project.start_date, project.release_date), (date(2026, 11, 16), date(2026, 12, 30)))
        self.assertEqual(project.milestones.get().name, "Release")

        # Progress made in PMS survives a re-import; plan changes in the document are applied.
        c.patch(self.url(f"tasks/{t.id}/"), {"status": "done"}, format="json")
        r = c.post(self.url("workbook/"), {"file": self.named_doc()}, format="multipart")
        self.assertEqual(r.json()["summary"]["tasks"], {"created": 0, "updated": 0})
        r = c.post(self.url("workbook/"), {"file": self.named_doc(e105_sp=13)}, format="multipart")
        self.assertEqual(r.json()["summary"]["tasks"], {"created": 0, "updated": 1})
        t.refresh_from_db()
        self.assertEqual((t.story_points, t.status), (13, "done"))
        self.assertEqual(Task.objects.filter(project_id=self.pid).count(), 3)

    def test_manager_import_matches_developers_but_only_the_owner_assigns(self):
        manager = User.objects.create_user("mgr", "m@example.com", "pw")
        Membership.objects.create(project_id=self.pid, user=manager, role="manager")
        r = self.api(manager).post(self.url("workbook/"), {"file": self.named_doc()}, format="multipart")
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertFalse(body["assigned"])
        self.assertIn("Only the project owner can assign tasks, so 2 tasks were not assigned", body["warnings"][0])
        self.assertEqual(body["people"][0]["member"], "dev")  # still matched and shown
        self.assertFalse(Task.objects.filter(project_id=self.pid, assignee__isnull=False).exists())

        r = self.api(self.owner).post(self.url("workbook/"), {"file": self.named_doc()}, format="multipart")
        self.assertTrue(r.json()["assigned"])
        self.assertEqual(r.json()["summary"]["tasks"], {"created": 0, "updated": 2})
        self.assertEqual(Task.objects.get(code="E1-05").assignee, self.dev)

    def test_sprint_tables_with_placeholders_and_details_create_a_project(self):
        from datetime import date
        doc = make_docx(
            ("p", "ACME PORTAL (ACME)"),
            ("title", "Developer Task Distribution"),
            ("table", [["Item", "Detail"], ["Project start", "Monday 16 November 2099 (Day 1)"],
                       ["Planned release", "Wednesday 30 December 2099"]]),
            ("h2", "Sprint 0 · Mon 16 Nov – Tue 17 Nov · 5 SP"),
            ("table", [["Developer", "Tasks", "SP", "Other activities"],
                       ["Developer 01", "No story-point tasks", 0, "Architecture walkthrough"],
                       ["Developer 02", "E1-01 Project setup & CI/CD (5 SP)", 5, "—"],
                       ["Sprint total", "", 5, ""]]),
            ("h3", "E1-01  Project setup & CI/CD"),
            ("table", [["Field", "Detail"], ["Owner", "Dev 02"], ["Story points / priority", "5 SP · High"],
                       ["User story", "As the team, we want CI."], ["Acceptance criteria", "CI builds on every commit."]]),
        )
        r = self.api(self.dev).post("/api/projects/import/", {"file": doc}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        body = r.json()
        self.assertEqual((body["project"]["name"], body["project"]["code"], body["project"]["my_role"]),
                         ("Acme Portal", "ACME", "owner"))
        p = Project.objects.get(pk=body["project"]["id"])
        self.assertEqual((p.start_date, p.release_date), (date(2099, 11, 16), date(2099, 12, 30)))
        s0 = p.sprints.get()
        self.assertEqual((s0.name, s0.start_date, s0.end_date), ("S0", date(2099, 11, 16), date(2099, 11, 17)))
        t = p.tasks.get()
        self.assertEqual((t.code, t.title, t.story_points, t.priority, t.sprint, t.assignee),
                         ("E1-01", "Project setup & CI/CD", 5, "high", s0, None))
        self.assertIn("Acceptance criteria: CI builds on every commit.", t.description)
        self.assertIn("Developer 02 (1 task, 5 SP)", body["warnings"][0])  # "Dev 02" is the same person

    def test_document_without_tasks_is_rejected_and_permissions_apply(self):
        doc = make_docx(("title", "Meeting notes"), ("table", [["Ceremony", "When"], ["Stand-up", "09:15"]]))
        r = self.api(self.owner).post(self.url("workbook/"), {"file": doc}, format="multipart")
        self.assertEqual(r.status_code, 400)
        self.assertIn("No task list was found", r.json()["errors"][0])
        self.assertEqual(Task.objects.filter(project_id=self.pid).count(), 0)
        r = self.api(self.dev).post(self.url("workbook/"), {"file": self.named_doc()}, format="multipart")
        self.assertEqual(r.status_code, 403)

    def test_reading_helpers(self):
        from datetime import date
        from . import distribution as d
        anchor = date(2026, 11, 16)
        self.assertEqual(d._range("Mon 28 Dec – Sun 3 Jan", anchor), (date(2026, 12, 28), date(2027, 1, 3)))
        self.assertEqual(d._range("Day 1–2 (16–17 Nov)", anchor), (date(2026, 11, 16), date(2026, 11, 17)))
        self.assertEqual(d._sprint_key("Sprint 01"), d._sprint_key("S1"))
        self.assertIsNone(d._sprint_key("TBD"))
        self.assertEqual(d._pkey("Dev 03"), d._pkey("Developer 3"))
        self.assertEqual(d._person("Developer 03 with Developer 02"), "Developer 03")
        m = d.TASK_LINE.match("E1-05 Core DB schema (8 SP)")
        self.assertEqual((m.group("code"), m.group("title"), m.group("sp")), ("E1-05", "Core DB schema", "8 SP"))


class CsrfSessionProbeTests(TestCase):
    def test_csrf_reports_current_user_or_null(self):
        c = APIClient()
        self.assertIsNone(c.get("/api/auth/csrf/").json()["user"])
        user = User.objects.create_user("zed", "z@example.com", "pw")
        c.force_authenticate(user)
        self.assertEqual(c.get("/api/auth/csrf/").json()["user"]["username"], "zed")


class RoleAndPrivacyTests(ProjectTestBase):
    def emails(self, user):
        return {m["user"]["username"]: m["email"] for m in self.api(user).get(self.url("members/")).json()}

    def test_member_emails_only_for_managers_and_yourself(self):
        self.assertEqual(self.emails(self.owner),
                         {"owner": "o@example.com", "dev": "d@example.com", "viewer": "v@example.com"})
        self.assertEqual(self.emails(self.dev), {"owner": None, "dev": "d@example.com", "viewer": None})
        self.assertEqual(self.emails(self.viewer), {"owner": None, "dev": None, "viewer": "v@example.com"})

    def test_pending_invitations_are_for_managers_only(self):
        newbie = User.objects.create_user("newbie", "n@example.com", "pw")
        self.api(self.owner).post(self.url("invitations/"), {"identifier": "newbie", "role": "viewer"}, format="json")
        self.assertEqual(self.api(self.owner).get(self.url("invitations/")).json()[0]["email"], newbie.email)
        for user in (self.dev, self.viewer):
            self.assertEqual(self.api(user).get(self.url("invitations/")).status_code, 403)
        self.assertEqual(self.api(self.outsider).get(self.url("invitations/")).status_code, 404)

    def test_workbook_team_emails_only_in_a_managers_download(self):
        import io
        from openpyxl import load_workbook

        def team_emails(user):
            wb = load_workbook(io.BytesIO(self.api(user).get(self.url("workbook/")).content))
            return {row[2] for row in wb["Team"].iter_rows(min_row=5, values_only=True) if row[0]}

        self.assertIn("d@example.com", team_emails(self.owner))
        self.assertEqual(team_emails(self.dev), {None})

    def test_non_managers_are_refused_before_validation(self):
        for user in (self.dev, self.viewer):
            r = self.api(user).patch(self.url(), {"release_date": "not a date"}, format="json")
            self.assertEqual(r.status_code, 403)
            self.assertEqual(self.api(user).delete(self.url()).status_code, 403)
        self.assertEqual(self.api(self.outsider).patch(self.url(), {"name": "x"}, format="json").status_code, 404)

    def test_viewers_cannot_write_or_import(self):
        c = self.api(self.viewer)
        self.assertEqual(c.post(self.url("tasks/"), {"title": "x"}, format="json").status_code, 403)
        self.assertEqual(c.post(self.url("risks/"), {"title": "x"}, format="json").status_code, 403)
        self.assertEqual(c.post(self.url("tasks/import/"), {}, format="multipart").status_code, 403)
        self.assertEqual(self.api(self.dev).post(self.url("sprints/"), {"name": "S9"}, format="json").status_code,
                         403)
        self.assertEqual(self.api(self.dev).get(self.url("report/")).status_code, 403)

    def test_bad_ids_in_filters_are_400_not_server_errors(self):
        c = self.api(self.dev)
        for q in ("sprint=abc", "assignee=1;drop", "milestone=x"):
            self.assertEqual(c.get(self.url(f"tasks/?{q}")).status_code, 400, q)
        self.assertEqual(c.get(self.url("comments/?task=abc")).status_code, 400)
        self.assertEqual(c.get(self.url("tasks/?sprint=none")).status_code, 200)


class MemberReportTests(ProjectTestBase):
    def member_url(self, user):
        return self.url(f"report/member/{user.id}/")

    def test_figures_match_the_members_tasks(self):
        from datetime import date, timedelta
        c = self.api(self.owner)
        s1 = c.post(self.url("sprints/"), {"name": "S1"}, format="json").json()["id"]
        past = (date.today() - timedelta(days=3)).isoformat()
        for title, sp, st, pct, due in [("A", 5, "done", 100, None), ("B", 3, "in_progress", 50, past),
                                        ("C", 2, "blocked", 0, None)]:
            c.post(self.url("tasks/"), {"title": title, "story_points": sp, "status": st, "percent_done": pct,
                                        "sprint": s1, "assignee": self.dev.id, "due_date": due}, format="json")
        c.post(self.url("tasks/"), {"title": "Someone else's", "story_points": 10}, format="json")

        r = c.get(self.member_url(self.dev))
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertEqual(body["member"]["user"]["username"], "dev")
        self.assertEqual(sorted(t["title"] for t in body["tasks"]), ["A", "B", "C"])
        s = body["summary"]
        self.assertEqual((s["tasks"], s["sp_total"], s["sp_done"], s["percent_complete"]), (3, 10, 5, 50.0))
        self.assertEqual((s["earned_sp"], s["percent_of_project"]), (6.5, 50.0))
        self.assertEqual((s["tasks_blocked"], s["overdue_tasks"]), (1, 1))
        self.assertEqual([(x["name"], x["sp_total"], x["sp_done"]) for x in s["sprints"]], [("S1", 10, 5)])
        # The same person's row in the general report agrees.
        row = next(x for x in c.get(self.url("report/")).json()["dashboard"]["workload"]["rows"]
                   if x["user"]["id"] == self.dev.id)
        self.assertEqual((row["total"], row["done"]), (10, 5))

    def test_owners_see_anyone_members_only_themselves(self):
        self.assertEqual(self.api(self.owner).get(self.member_url(self.dev)).status_code, 200)
        self.assertEqual(self.api(self.dev).get(self.member_url(self.dev)).status_code, 200)
        self.assertEqual(self.api(self.viewer).get(self.member_url(self.viewer)).status_code, 200)
        self.assertEqual(self.api(self.dev).get(self.member_url(self.viewer)).status_code, 403)
        self.assertEqual(self.api(self.dev).get(self.member_url(self.owner)).status_code, 403)
        self.assertEqual(self.api(self.outsider).get(self.member_url(self.outsider)).status_code, 404)
        self.assertEqual(self.api(self.owner).get(self.member_url(self.outsider)).status_code, 404)

    def test_generating_is_recorded_in_the_activity_feed(self):
        from .models import Activity
        self.api(self.owner).get(self.member_url(self.dev))
        self.assertTrue(Activity.objects.filter(project_id=self.pid, verb="generated",
                                                entity_label="Individual report: dev").exists())

    def test_reports_split_issues_into_open_and_resolved_with_details(self):
        c = self.api(self.owner)
        for title, sev, st, owner in [("Login fails", "critical", "open", self.dev.id),
                                      ("Slow page", "low", "in_progress", None),
                                      ("Typo", "medium", "resolved", self.dev.id),
                                      ("Old bug", "high", "closed", None)]:
            r = c.post(self.url("issues/"), {"title": title, "description": f"{title} details", "severity": sev,
                                             "status": st, "owner": owner}, format="json")
            self.assertEqual(r.status_code, 201, r.content)

        general = c.get(self.url("report/")).json()
        self.assertEqual(sorted(i["title"] for i in general["open_issues"]), ["Login fails", "Slow page"])
        self.assertEqual(sorted(i["title"] for i in general["resolved_issues"]), ["Old bug", "Typo"])
        issue = next(i for i in general["open_issues"] if i["title"] == "Login fails")
        self.assertEqual(issue["description"], "Login fails details")
        self.assertEqual(issue["reported_by_detail"]["username"], "owner")
        self.assertTrue(all(i["resolved_at"] for i in general["resolved_issues"]))

        mine = self.api(self.dev).get(self.member_url(self.dev)).json()
        self.assertEqual([i["title"] for i in mine["open_issues"]], ["Login fails"])
        self.assertEqual([i["title"] for i in mine["resolved_issues"]], ["Typo"])
