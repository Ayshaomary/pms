"""Excel workbook for a whole project: download it, fill it in, import it back.

The same workbook serves three purposes:
- a blank template, imported to create a new project;
- an export of an existing project, filled with its current data;
- an update: edit that export and import it again — any time, as often as needed.

Every sheet except Project has an ID column. Rows with an ID update that record; rows without one
are new. Tasks without an ID are also matched by Code, sprints and milestones by Name. Rows deleted
from the sheet are left alone in the project (the import never deletes anything).
"""

import io
import re
from dataclasses import dataclass
from datetime import date, datetime

from django.db import transaction
from openpyxl import Workbook, load_workbook
from django.utils import timezone
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.properties import PageSetupProperties

from notifications import service as alerts

from . import activity
from .models import Issue, Membership, Milestone, Project, Risk, Sprint, Task
from .permissions import can_assign_tasks, get_membership

MAX_ROWS = 5000
MAX_BYTES = 5 * 1024 * 1024
HEADER_ROW = 4             # rows 1-3 hold the PMS banner
FIRST_ROW = HEADER_ROW + 1
VALIDATION_ROWS = 1000     # how far down dropdowns, checks and colours reach
BLANK_ROWS = 60            # pre-formatted empty rows below the data, ready to fill in

YES_NO = ["Yes", "No"]


@dataclass
class Col:
    header: str
    attr: str
    width: int = 14
    kind: str = "text"        # text | int | date | bool | choice | ref
    choices: list = None      # labels shown in the dropdown (kind == choice)
    source: tuple = None      # (sheet, column letter) a dropdown draws from (kind == ref)
    required: bool = False
    note: str = ""            # tooltip shown when a cell in the column is selected


def _labels(choices):
    return [label for _, label in choices]


ID_NOTE = "Filled in by PMS. Leave blank for a new row; don't change it on existing rows."
OWNER_NOTE = "Username of a project member — pick from the list (Team sheet)."

SHEETS = {
    "Sprints": [
        Col("ID", "id", 7, "int", note=ID_NOTE),
        Col("Name", "name", 14, required=True, note="Short sprint name, e.g. S0, S1 …"),
        Col("Order", "order", 8, "int", note="Position in the sprint list (0, 1, 2 …)."),
        Col("Start", "start_date", 13, "date"),
        Col("End", "end_date", 13, "date", note="Must be on or after Start."),
        Col("Goal", "goal", 48),
    ],
    "Milestones": [
        Col("ID", "id", 7, "int", note=ID_NOTE),
        Col("Name", "name", 32, required=True),
        Col("Due date", "due_date", 13, "date"),
        Col("Sprint", "sprint", 12, "ref", source=("Sprints", "B"), note="Pick a sprint from the Sprints sheet."),
        Col("Done", "is_done", 9, "bool", choices=YES_NO),
        Col("Description", "description", 48),
    ],
    "Tasks": [
        Col("ID", "id", 7, "int", note=ID_NOTE),
        Col("Code", "code", 10, note="Requirement / ticket id, e.g. FR-2.1. Tasks are matched by Code on import."),
        Col("Title", "title", 38, required=True),
        Col("Description", "description", 36),
        Col("Sprint", "sprint", 10, "ref", source=("Sprints", "B"), note="Pick a sprint from the Sprints sheet."),
        Col("Milestone", "milestone", 22, "ref", source=("Milestones", "B"),
            note="Pick a milestone from the Milestones sheet."),
        Col("Owner", "assignee", 14, "ref", source=("Team", "A"), note=OWNER_NOTE),
        Col("SP", "story_points", 6, "int", note="Story points (whole number)."),
        Col("Status", "status", 13, "choice", choices=_labels(Task.Status.choices)),
        Col("% Done", "percent_done", 8, "int", note="0–100. 100 marks the task Done."),
        Col("Priority", "priority", 10, "choice", choices=_labels(Task.Priority.choices)),
        Col("Start", "start_date", 13, "date"),
        Col("Due", "due_date", 13, "date"),
    ],
    "Risks": [
        Col("ID", "id", 7, "int", note=ID_NOTE),
        Col("Title", "title", 36, required=True),
        Col("Description", "description", 36),
        Col("Probability", "probability", 12, "choice", choices=_labels(Risk.Level.choices)),
        Col("Impact", "impact", 10, "choice", choices=_labels(Risk.Level.choices)),
        Col("Status", "status", 12, "choice", choices=_labels(Risk.Status.choices)),
        Col("Owner", "owner", 14, "ref", source=("Team", "A"), note=OWNER_NOTE),
        Col("Mitigation", "mitigation", 40),
    ],
    "Issues": [
        Col("ID", "id", 7, "int", note=ID_NOTE),
        Col("Title", "title", 36, required=True),
        Col("Description", "description", 36),
        Col("Severity", "severity", 11, "choice", choices=_labels(Issue.Severity.choices)),
        Col("Status", "status", 12, "choice", choices=_labels(Issue.Status.choices)),
        Col("Owner", "owner", 14, "ref", source=("Team", "A"), note=OWNER_NOTE),
        Col("Task", "task", 12, note="Code of the related task (Tasks sheet)."),
    ],
}

SHEET_INTRO = {
    "Sprints": "Time-boxed iterations. Tasks and milestones refer to sprints by Name.",
    "Milestones": "Key deliverables. Set Done to Yes when reached.",
    "Tasks": "The task tracker — same columns as the Tasks page in PMS.",
    "Risks": "Risk register. Score = Probability × Impact.",
    "Issues": "Problems that have already happened.",
    "Team": "Project members — reference only. Invite people from the Team page in PMS.",
}

PROJECT_FIELDS = [
    ("Name", "name", "Required."),
    ("Code", "code", "Short key, e.g. PES."),
    ("Description", "description", ""),
    ("Window start", "start_date", "Not after Window end or Release date. Past dates are fine."),
    ("Window end", "end_date", "Not after the Release date."),
    ("Release date", "release_date", ""),
]

# ---- PMS look: the "water drop" theme (colours from the light tokens in frontend/src/styles.css)
FONT = "Segoe UI"
ACCENT, ACCENT_INK, ACCENT_SOFT = "0574B2", "045A8B", "DBF0FA"
AQUA = "19B8CC"
TEXT, TEXT_2, TEXT_3 = "0B2533", "34505F", "56717F"
BG, SURFACE, SURFACE_2 = "EEF7FB", "FBFEFF", "E6F3F9"
BORDER, BORDER_STRONG = "D2E6EF", "B3D2E0"
# chip colours: (text, fill)
CHIP = {
    "good": ("07714F", "DDF5EC"),
    "accent": (ACCENT_INK, ACCENT_SOFT),
    "critical": ("AD2335", "FCE6E9"),
    "serious": ("9A4A26", "FDEBE2"),
    "warning": ("7D5200", "FEF2D3"),
    "muted": (TEXT_2, SURFACE_2),
}
CHIP_FOR = {
    "Done": "good", "Resolved": "good", "Yes": "good",
    "In progress": "accent", "Monitoring": "accent",
    "Blocked": "critical", "Critical": "critical",
    "High": "serious",
    "Medium": "warning", "Open": "warning",
    "Not started": "muted", "Low": "muted", "Closed": "muted", "No": "muted",
}


def _fill(color):
    return PatternFill("solid", fgColor=color)


def _font(color=TEXT, size=10, bold=False, italic=False):
    return Font(name=FONT, color=color, size=size, bold=bold, italic=italic)


LINE = Side(style="thin", color=BORDER)
ROW_BORDER = Border(bottom=LINE)
INPUT_BORDER = Border(*(Side(style="thin", color=BORDER_STRONG),) * 4)
HEAD_BORDER = Border(bottom=Side(style="medium", color=ACCENT))


class WorkbookError(Exception):
    def __init__(self, errors):
        super().__init__("; ".join(errors))
        self.errors = errors


# ---------------------------------------------------------------- export

def _display(obj, col):
    value = getattr(obj, col.attr)
    if col.kind == "bool":
        return "Yes" if value else "No"
    if col.kind == "choice":
        return getattr(obj, f"get_{col.attr}_display")()
    if col.attr in ("sprint", "milestone"):
        return value.name if value else None
    if col.attr in ("assignee", "owner"):
        return value.username if value else None
    if col.attr == "task":
        return (value.code or str(value.id)) if value else None
    return value if value != "" else None


def _sheet_base(ws, title, project, width, intro=""):
    """Gridlines off, PMS banner in rows 1-3 (pale water with an aqua water-line), ocean-blue tab."""
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = ACCENT
    ws.sheet_view.zoomScale = 100
    last = get_column_letter(width)
    for r in (1, 2, 3):
        for c in range(1, width + 1):
            ws.cell(row=r, column=c).fill = _fill(BG)
    ws.row_dimensions[1].height = 30
    ws.row_dimensions[2].height = 18
    ws.row_dimensions[3].height = 18
    ws.merge_cells(f"A1:{last}1")
    ws["A1"].value = f"💧 PMS   ·   {title}"
    ws["A1"].font = _font(ACCENT, 15, bold=True)
    ws["A1"].alignment = Alignment(vertical="center")
    ws.merge_cells(f"A2:{last}2")
    if project is not None:
        who = f"{project.code} — {project.name}" if project.code else project.name
        ws["A2"].value = f"{who}   ·   exported {timezone.localdate():%d %b %Y}"
    else:
        ws["A2"].value = "New project template"
    ws["A2"].font = _font(TEXT, 10, bold=True)
    ws.merge_cells(f"A3:{last}3")
    ws["A3"].value = intro
    ws["A3"].font = _font(TEXT_3, 9, italic=True)
    for c in range(1, width + 1):
        ws.cell(row=3, column=c).border = Border(bottom=Side(style="medium", color=AQUA))
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.print_title_rows = f"{HEADER_ROW}:{HEADER_ROW}"


def _header_row(ws, headers, id_first=False):
    ws.row_dimensions[HEADER_ROW].height = 22
    for i, h in enumerate(headers, start=1):
        c = ws.cell(row=HEADER_ROW, column=i, value=h)
        muted = id_first and i == 1
        c.font = _font(TEXT_3 if muted else ACCENT_INK, 10, bold=True)
        c.fill = _fill(SURFACE_2 if muted else ACCENT_SOFT)
        c.border = HEAD_BORDER
        c.alignment = Alignment(vertical="center")
    ws.freeze_panes = f"A{FIRST_ROW}"


def _style_rows(ws, cols, upto):
    for r in range(FIRST_ROW, upto + 1):
        zebra = (r - FIRST_ROW) % 2 == 1
        for i, col in enumerate(cols, start=1):
            c = ws.cell(row=r, column=i)
            c.border = ROW_BORDER
            c.fill = _fill(SURFACE_2 if zebra else "FFFFFF")
            c.alignment = Alignment(vertical="top", wrap_text=col.width >= 30)
            if col.attr == "id":
                c.font = _font(TEXT_3, 9)
                c.alignment = Alignment(horizontal="center", vertical="top")
            else:
                c.font = _font(TEXT, 10, bold=col.attr in ("title", "name"))
            if col.kind == "date":
                c.number_format = "yyyy-mm-dd"
            elif col.kind in ("int", "choice", "bool"):
                c.alignment = Alignment(horizontal="center", vertical="top")


def _chips(ws, letter, choices):
    """Colour cells like the app's status / priority chips."""
    rng = f"{letter}{FIRST_ROW}:{letter}{VALIDATION_ROWS}"
    for value in choices:
        tone = CHIP_FOR.get(value)
        if not tone:
            continue
        ink, bg = CHIP[tone]
        ws.conditional_formatting.add(rng, CellIsRule(
            operator="equal", formula=[f'"{value}"'],
            font=Font(name=FONT, color=ink, bold=True), fill=_fill(bg),
        ))


def _validations(ws, cols):
    for i, col in enumerate(cols, start=1):
        letter = get_column_letter(i)
        rng = f"{letter}{FIRST_ROW}:{letter}{VALIDATION_ROWS}"
        dv = None
        if col.choices:
            dv = DataValidation(type="list", formula1='"%s"' % ",".join(col.choices), allow_blank=True)
            dv.error, dv.errorTitle = f"Choose one of: {', '.join(col.choices)}.", col.header
            dv.showErrorMessage = True
            _chips(ws, letter, col.choices)
        elif col.source:
            sheet, src = col.source
            dv = DataValidation(type="list", allow_blank=True,
                                formula1=f"={sheet}!${src}${FIRST_ROW}:${src}${VALIDATION_ROWS}")
            dv.showErrorMessage = False  # typing a new sprint / milestone name is fine
        elif col.kind == "date":
            dv = DataValidation(type="date", operator="greaterThan", formula1="DATE(2000,1,1)", allow_blank=True)
            dv.error, dv.errorTitle = "Enter a date, e.g. 2026-12-31.", col.header
            dv.showErrorMessage = True
        elif col.kind == "int" and col.attr != "id":
            hi = 100 if col.attr == "percent_done" else 100000
            dv = DataValidation(type="whole", operator="between", formula1="0", formula2=str(hi), allow_blank=True)
            dv.error, dv.errorTitle = f"Enter a whole number from 0 to {hi}.", col.header
            dv.showErrorMessage = True
        if dv is None and not col.note:
            continue
        if dv is None:
            dv = DataValidation(allow_blank=True)  # tooltip only
        note = col.note or ("Date, e.g. 2026-12-31." if col.kind == "date" else "")
        if note or col.required:
            dv.promptTitle = col.header + (" (required)" if col.required else "")
            dv.prompt = note or "Required."
            dv.showInputMessage = True
        ws.add_data_validation(dv)
        dv.add(rng)


def _start_sheet(wb, project, team_count):
    ws = wb.active
    ws.title = "Start here"
    ws.sheet_properties.tabColor = ACCENT_INK
    _sheet_base(ws, "Project workbook", project, 3,
                "Fill in this workbook and import it into PMS to create or update a project.")
    ws.column_dimensions["A"].width = 5
    ws.column_dimensions["B"].width = 30
    ws.column_dimensions["C"].width = 90
    steps = [
        ("Project", "Name, code, description and the project's dates."),
        ("Sprints", "One row per sprint. Tasks and milestones pick sprints by Name."),
        ("Milestones", "Key deliverables with due dates."),
        ("Tasks", "The task tracker: owner, story points, status, % done, priority, dates."),
        ("Risks", "Risk register: probability, impact, status, owner, mitigation."),
        ("Issues", "Problems found, linked to a task by its Code."),
        ("Team", f"Members you can pick as owners ({team_count} now). Invite new people in PMS."),
    ]
    r = HEADER_ROW
    ws.cell(row=r, column=2, value="Sheets").font = _font(TEXT, 12, bold=True)
    for i, (sheet, what) in enumerate(steps, start=1):
        r += 1
        ws.cell(row=r, column=1, value=i).font = _font(ACCENT, 10, bold=True)
        link = ws.cell(row=r, column=2, value=sheet)
        link.hyperlink = f"#'{sheet}'!A1"
        link.font = Font(name=FONT, color=ACCENT_INK, bold=True, underline="single")
        ws.cell(row=r, column=3, value=what).font = _font(TEXT_2)
        for c in (1, 2, 3):
            ws.cell(row=r, column=c).border = ROW_BORDER

    r += 2
    ws.cell(row=r, column=2, value="How it works").font = _font(TEXT, 12, bold=True)
    rules = [
        "Blank ID = a new row.  A row with an ID updates that record — don't change IDs.",
        "Pick values from the dropdowns; hover a column header cell to see what it expects.  * = required.",
        "Import: PMS → Projects → Import from Excel (new project), or the project's Team page → Import updates.",
        "Re-import an edited copy as often as you like — nothing is duplicated.",
        "If anything is wrong, nothing is imported and PMS lists each problem with its sheet and row.",
        "Deleting a row here doesn't delete it in PMS — delete it in the app instead.",
    ]
    for rule in rules:
        r += 1
        ws.cell(row=r, column=1, value="•").font = _font(ACCENT, 10, bold=True)
        ws.cell(row=r, column=1).alignment = Alignment(horizontal="right")
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=3)
        ws.cell(row=r, column=2, value=rule).font = _font(TEXT_2)

    r += 2
    ws.cell(row=r, column=2, value="Status colours").font = _font(TEXT, 12, bold=True)
    for value, meaning in [("Not started", "not begun"), ("In progress", "being worked on"),
                           ("Blocked", "needs attention"), ("Done", "complete")]:
        r += 1
        ink, bg = CHIP[CHIP_FOR[value]]
        chip = ws.cell(row=r, column=2, value=value)
        chip.font, chip.fill = Font(name=FONT, color=ink, bold=True), _fill(bg)
        chip.alignment = Alignment(horizontal="center")
        ws.cell(row=r, column=3, value=meaning).font = _font(TEXT_3)


def _project_sheet(wb, project):
    ws = wb.create_sheet("Project")
    _sheet_base(ws, "Project", project, 3, "Project details. Dates may be in the past; start ≤ end ≤ release.")
    ws.column_dimensions["A"].width = 18
    ws.column_dimensions["B"].width = 46
    ws.column_dimensions["C"].width = 62
    _header_row(ws, ["Field", "Value", "Rules"])
    for r, (label, attr, note) in enumerate(PROJECT_FIELDS, start=FIRST_ROW):
        ws.row_dimensions[r].height = 20 if attr != "description" else 48
        a = ws.cell(row=r, column=1, value=label + (" *" if attr == "name" else ""))
        a.font, a.alignment = _font(TEXT, 10, bold=True), Alignment(vertical="top")
        v = ws.cell(row=r, column=2, value=(getattr(project, attr) or None) if project else None)
        v.font, v.border, v.fill = _font(TEXT, 10, bold=attr == "name"), INPUT_BORDER, _fill("FFFFFF")
        v.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
        if attr.endswith("_date"):
            v.number_format = "yyyy-mm-dd"
            dv = DataValidation(type="date", operator="greaterThan", formula1="DATE(2000,1,1)", allow_blank=True)
            dv.error, dv.errorTitle, dv.showErrorMessage = "Enter a date, e.g. 2026-12-31.", label, True
            dv.promptTitle, dv.prompt, dv.showInputMessage = label, note, True
            ws.add_data_validation(dv)
            dv.add(v.coordinate)
        n = ws.cell(row=r, column=3, value=note)
        n.font, n.alignment = _font(TEXT_3, 9, italic=True), Alignment(vertical="top", wrap_text=True)

    # Live overview, like the dashboard's KPI tiles. Recalculates as the other sheets are edited.
    r = FIRST_ROW + len(PROJECT_FIELDS) + 1
    ws.cell(row=r, column=1, value="Overview").font = _font(TEXT, 12, bold=True)
    ws.cell(row=r, column=3, value="Calculated from the other sheets.").font = _font(TEXT_3, 9, italic=True)

    def col(sheet, attr):
        letter = get_column_letter(next(i for i, c in enumerate(SHEETS[sheet], 1) if c.attr == attr))
        return f"{sheet}!${letter}${FIRST_ROW}:${letter}${VALIDATION_ROWS}"

    sp, status = col("Tasks", "story_points"), col("Tasks", "status")
    kpis = [
        ("Tasks", f"=COUNTA({col('Tasks', 'title')})", "0"),
        ("Story points", f"=SUM({sp})", "0"),
        ("SP done", f'=SUMIF({status},"Done",{sp})', "0"),
        ("Progress", f"=IF(SUM({sp})=0,0,SUMIF({status},\"Done\",{sp})/SUM({sp}))", "0.0%"),
        ("Blocked tasks", f'=COUNTIF({status},"Blocked")', "0"),
        ("Open risks", f'=COUNTIF({col("Risks", "status")},"Open")+COUNTIF({col("Risks", "status")},"Monitoring")', "0"),
        ("Open issues", f'=COUNTIF({col("Issues", "status")},"Open")+COUNTIF({col("Issues", "status")},"In progress")',
         "0"),
    ]
    for label, formula, fmt in kpis:
        r += 1
        ws.row_dimensions[r].height = 20
        a = ws.cell(row=r, column=1, value=label)
        a.font, a.fill, a.border = _font(TEXT_2), _fill(SURFACE), ROW_BORDER
        b = ws.cell(row=r, column=2, value=formula)
        b.font, b.fill, b.border, b.number_format = _font(ACCENT_INK, 12, bold=True), _fill(SURFACE), ROW_BORDER, fmt
        b.alignment = Alignment(horizontal="left")
        ws.cell(row=r, column=3).fill = _fill(SURFACE)
        ws.cell(row=r, column=3).border = ROW_BORDER


def build_workbook(project=None, show_emails=False):
    """Return .xlsx bytes styled like PMS. With no project, a blank template.

    The Team sheet lists emails only with show_emails (a manager's download)."""
    wb = Workbook()
    wb.properties.title = f"PMS — {project.name}" if project else "PMS — project template"
    wb.properties.creator = "PMS"

    members = list(Membership.objects.filter(project=project).select_related("user")) if project else []
    _start_sheet(wb, project, len(members))
    _project_sheet(wb, project)

    querysets = {}
    if project is not None:
        querysets = {
            "Sprints": project.sprints.all(),
            "Milestones": project.milestones.select_related("sprint"),
            "Tasks": project.tasks.select_related("sprint", "milestone", "assignee").order_by(
                "sprint__order", "sprint__start_date", "id"),
            "Risks": project.risks.select_related("owner").order_by("id"),
            "Issues": project.issues.select_related("owner", "task").order_by("id"),
        }

    for name, cols in SHEETS.items():
        ws = wb.create_sheet(name)
        _sheet_base(ws, name, project, len(cols), SHEET_INTRO[name] + "   * = required")
        for i, col in enumerate(cols, start=1):
            ws.column_dimensions[get_column_letter(i)].width = col.width
        _header_row(ws, [c.header + (" *" if c.required else "") for c in cols], id_first=True)
        rows = [[_display(obj, c) for c in cols] for obj in querysets.get(name, [])]
        for r, values in enumerate(rows, start=FIRST_ROW):
            for i, v in enumerate(values, start=1):
                ws.cell(row=r, column=i, value=v)
        last = FIRST_ROW + len(rows) + BLANK_ROWS - 1
        _style_rows(ws, cols, last)
        _validations(ws, cols)
        ws.auto_filter.ref = f"A{HEADER_ROW}:{get_column_letter(len(cols))}{last}"
        ws.print_area = f"A1:{get_column_letter(len(cols))}{max(FIRST_ROW, FIRST_ROW + len(rows) - 1)}"

    team = wb.create_sheet("Team")
    team.sheet_properties.tabColor = TEXT_3
    _sheet_base(team, "Team", project, 4, SHEET_INTRO["Team"])
    for w, letter in zip([18, 26, 32, 18], "ABCD"):
        team.column_dimensions[letter].width = w
    _header_row(team, ["Username", "Name", "Email", "Role"])
    for r, m in enumerate(members, start=FIRST_ROW):
        email = m.user.email if show_emails else ""
        values = [m.user.username, m.user.get_full_name() or m.user.username, email, m.get_role_display()]
        for i, v in enumerate(values, start=1):
            c = team.cell(row=r, column=i, value=v)
            c.font, c.border = _font(TEXT, 10, bold=i == 1), ROW_BORDER
        role = team.cell(row=r, column=4)
        role.font, role.fill = _font(ACCENT_INK, 10, bold=True), _fill(ACCENT_SOFT)
    if not members:
        team.cell(row=FIRST_ROW, column=1, value="You'll be the owner. Invite teammates from PMS after importing.") \
            .font = _font(TEXT_3, 9, italic=True)

    wb.active = 0
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---------------------------------------------------------------- import

def _norm(s):
    return re.sub(r"[\s_\-.%*]", "", str(s or "").strip().lower())


def _text(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


class _Reader:
    """Parses cell values, collecting warnings (fixable) and errors (block the import)."""

    def __init__(self):
        self.errors, self.warnings = [], []

    def where(self, sheet, row, col):
        return f"{sheet} row {row}, {col.header}"

    def date(self, v, at):
        if v in (None, ""):
            return None
        if isinstance(v, datetime):
            return v.date()
        if isinstance(v, date):
            return v
        s = _text(v)
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d %b %Y", "%d %B %Y", "%d-%b-%Y", "%m/%d/%Y"):
            try:
                return datetime.strptime(s, fmt).date()
            except ValueError:
                continue
        self.errors.append(f"{at}: '{s}' is not a date (use YYYY-MM-DD).")
        return None

    def int(self, v, at, default=0, lo=0, hi=None):
        if v in (None, ""):
            return default
        try:
            n = int(round(float(_text(v).replace("%", "").replace(",", ""))))
        except ValueError:
            self.warnings.append(f"{at}: '{_text(v)}' is not a number — used {default}.")
            return default
        if isinstance(v, float) and 0 < v <= 1 and at.endswith("% Done"):
            n = int(round(v * 100))  # Excel percentage format stores 50% as 0.5
        if n < lo or (hi is not None and n > hi):
            clamped = max(lo, min(hi if hi is not None else n, n))
            self.warnings.append(f"{at}: {n} is out of range — used {clamped}.")
            n = clamped
        return n

    def choice(self, v, at, choices, default):
        """`choices` is a Django choices list of (value, label)."""
        if v in (None, ""):
            return default
        key = _norm(v)
        for value, label in choices:
            if key in (_norm(value), _norm(label)):
                return value
        allowed = ", ".join(label for _, label in choices)
        self.warnings.append(f"{at}: '{_text(v)}' isn't one of {allowed} — used the default.")
        return default

    def bool(self, v):
        return _norm(v) in ("yes", "y", "true", "1", "done", "x")


def _rows(wb, name, cols, reader):
    """Yield (row_number, {attr: raw value}) for non-empty rows of a sheet."""
    if name not in wb.sheetnames:
        return
    ws = wb[name]
    by_header = {_norm(c.header): c for c in cols}
    it = enumerate(ws.iter_rows(values_only=True), start=1)
    # The header is the first row (within the top 10) naming at least two known columns;
    # rows above it are the PMS banner. Older files have it on row 1.
    index, start = {}, None
    for n, row in it:
        found = {}
        for i, h in enumerate(row):
            col = by_header.get(_norm(h)) if h is not None else None
            if col and col.attr not in found:
                found[col.attr] = i
        if len(found) >= 2:
            index, start = found, n
            break
        if n >= 10:
            break
    if start is None:
        return
    for n, row in it:
        if n > start + MAX_ROWS:
            reader.errors.append(f"{name}: more than {MAX_ROWS} rows.")
            return
        values = {attr: (row[i] if i < len(row) else None) for attr, i in index.items()}
        if all(v in (None, "") for v in values.values()):
            continue
        yield n, values


def _col(sheet, attr):
    return next(c for c in SHEETS[sheet] if c.attr == attr)


def _project_values(wb, reader):
    if "Project" not in wb.sheetnames:
        reader.errors.append("The workbook has no 'Project' sheet. Start from the downloaded template.")
        return {}
    by_label = {_norm(label): attr for label, attr, _ in PROJECT_FIELDS}
    out = {}
    for row in wb["Project"].iter_rows(min_row=2, values_only=True):
        if not row or row[0] is None:
            continue
        attr = by_label.get(_norm(row[0]))
        if attr:
            out[attr] = row[1] if len(row) > 1 else None
    data = {}
    for _, attr, _ in PROJECT_FIELDS:
        v = out.get(attr)
        if attr.endswith("_date"):
            d = reader.date(v, f"Project, {attr.replace('_', ' ')}")
            data[attr] = d.isoformat() if d else None
        else:
            data[attr] = _text(v)
    return data


def import_workbook(upload, user, project=None):
    """Create a project (project=None) or update one from an uploaded .xlsx file.

    All or nothing: on any error nothing is saved and WorkbookError lists the problems.
    """
    from .serializers import ProjectSerializer  # avoid a circular import

    if upload.size > MAX_BYTES:
        raise WorkbookError([f"The file is larger than {MAX_BYTES // (1024 * 1024)} MB."])
    try:
        wb = load_workbook(upload, read_only=True, data_only=True)
    except Exception:
        raise WorkbookError(["This isn't a readable Excel (.xlsx) file."])

    reader = _Reader()
    creating = project is None
    summary = {k.lower(): {"created": 0, "updated": 0} for k in SHEETS}

    data = _project_values(wb, reader)
    if reader.errors:
        raise WorkbookError(reader.errors)
    if creating and not data.get("name"):
        raise WorkbookError(["Project sheet: Name is required."])
    if not creating and not data.get("name"):
        data.pop("name")  # keep the current name rather than blanking it
    ser = ProjectSerializer(project, data=data, partial=not creating, context={"imported": True})
    if not ser.is_valid():
        for field, msgs in ser.errors.items():
            reader.errors.append(f"Project sheet, {field.replace('_', ' ')}: {' '.join(str(m) for m in msgs)}")
        raise WorkbookError(reader.errors)

    with transaction.atomic():
        if creating:
            project = ser.save(created_by=user)
            Membership.objects.create(project=project, user=user, role=Membership.Role.OWNER)
            activity.log(project, user, "created", project)
        else:
            fields = [attr for _, attr, _ in PROJECT_FIELDS]
            before = activity.snapshot(project, fields)
            ser.save()
            changes = activity.diff(before, activity.snapshot(project, fields))
            if changes:
                activity.log(project, user, "updated", project, changes=changes)

        users = {}
        for m in Membership.objects.filter(project=project).select_related("user"):
            u = m.user
            for k in (u.username, u.email, u.get_full_name()):
                if k:
                    users.setdefault(k.strip().lower(), u)

        def person(v, at):
            name = _text(v)
            if not name:
                return None
            u = users.get(name.lower())
            if u is None:
                reader.warnings.append(f"{at}: '{name}' is not a project member — left empty.")
            return u

        def existing(model, ident, at):
            """The project's record with this ID (ignored when creating, so exports can be reused as copies)."""
            if creating or ident in (None, ""):
                return None
            pk = reader.int(ident, at, default=None)
            obj = model.objects.filter(project=project, pk=pk).first() if pk else None
            if obj is None:
                reader.warnings.append(f"{at}: no record with ID {_text(ident)} in this project — added as new.")
            return obj

        def upsert(sheet, obj, model, values, n):
            key = sheet.lower()
            if obj is None:
                obj = model.objects.create(project=project, **values)
                summary[key]["created"] += 1
                return obj, True
            for k, v in values.items():
                setattr(obj, k, v)
            obj.save()
            summary[key]["updated"] += 1
            return obj, False

        # Sprints
        sprints = {s.name.strip().lower(): s for s in project.sprints.all()}
        for n, row in _rows(wb, "Sprints", SHEETS["Sprints"], reader):
            w = lambda attr: reader.where("Sprints", n, _col("Sprints", attr))  # noqa: E731
            name = _text(row.get("name"))[:50]
            if not name:
                reader.warnings.append(f"Sprints row {n}: no Name — skipped.")
                continue
            start, end = reader.date(row.get("start_date"), w("start_date")), reader.date(row.get("end_date"), w("end_date"))
            if start and end and end < start:
                reader.errors.append(f"Sprints row {n}: End must be after Start.")
            obj = existing(Sprint, row.get("id"), w("id")) or sprints.get(name.lower())
            values = {"name": name, "start_date": start, "end_date": end, "goal": _text(row.get("goal")),
                      "order": reader.int(row.get("order"), w("order"),
                                          default=obj.order if obj else len(sprints))}
            obj, _ = upsert("Sprints", obj, Sprint, values, n)
            sprints[name.lower()] = obj

        def sprint_ref(v):
            name = _text(v)[:50]
            if not name:
                return None
            if name.lower() not in sprints:
                digits = re.findall(r"\d+", name)
                sprints[name.lower()] = Sprint.objects.create(
                    project=project, name=name, order=int(digits[0]) if digits else len(sprints))
                summary["sprints"]["created"] += 1
            return sprints[name.lower()]

        # Milestones
        milestones = {m.name.strip().lower(): m for m in project.milestones.all()}
        done_before = {m.id for m in milestones.values() if m.is_done}
        for n, row in _rows(wb, "Milestones", SHEETS["Milestones"], reader):
            w = lambda attr: reader.where("Milestones", n, _col("Milestones", attr))  # noqa: E731
            name = _text(row.get("name"))[:200]
            if not name:
                reader.warnings.append(f"Milestones row {n}: no Name — skipped.")
                continue
            obj = existing(Milestone, row.get("id"), w("id")) or milestones.get(name.lower())
            values = {"name": name, "due_date": reader.date(row.get("due_date"), w("due_date")),
                      "sprint": sprint_ref(row.get("sprint")), "is_done": reader.bool(row.get("is_done")),
                      "description": _text(row.get("description"))}
            if obj is None:
                values["order"] = len(milestones)
            obj, _ = upsert("Milestones", obj, Milestone, values, n)
            milestones[name.lower()] = obj

        def milestone_ref(v):
            name = _text(v)[:200]
            if not name:
                return None
            if name.lower() not in milestones:
                milestones[name.lower()] = Milestone.objects.create(project=project, name=name, order=len(milestones))
                summary["milestones"]["created"] += 1
            return milestones[name.lower()]

        # Tasks. Only owners assign them: for anyone else the Owner column is left as it is in PMS.
        can_assign = creating or can_assign_tasks(get_membership(project, user))
        not_assigned = 0
        tasks_by_code = {t.code.strip().lower(): t for t in project.tasks.exclude(code="")}
        task_alerts = []
        for n, row in _rows(wb, "Tasks", SHEETS["Tasks"], reader):
            w = lambda attr: reader.where("Tasks", n, _col("Tasks", attr))  # noqa: E731
            title = _text(row.get("title"))[:255]
            if not title:
                reader.warnings.append(f"Tasks row {n}: no Title — skipped.")
                continue
            code = _text(row.get("code"))[:30]
            obj = existing(Task, row.get("id"), w("id")) or (tasks_by_code.get(code.lower()) if code else None)
            status = reader.choice(row.get("status"), w("status"), Task.Status.choices, Task.Status.NOT_STARTED)
            pct = reader.int(row.get("percent_done"), w("percent_done"), lo=0, hi=100)
            if pct == 100 and status == Task.Status.NOT_STARTED and row.get("status") in (None, ""):
                status = Task.Status.DONE
            values = {
                "code": code, "title": title, "description": _text(row.get("description")),
                "sprint": sprint_ref(row.get("sprint")), "milestone": milestone_ref(row.get("milestone")),
                "assignee": person(row.get("assignee"), w("assignee")),
                "story_points": reader.int(row.get("story_points"), w("story_points")),
                "status": status, "percent_done": pct,
                "priority": reader.choice(row.get("priority"), w("priority"), Task.Priority.choices,
                                          Task.Priority.MEDIUM),
                "start_date": reader.date(row.get("start_date"), w("start_date")),
                "due_date": reader.date(row.get("due_date"), w("due_date")),
            }
            if not can_assign:
                wanted = values.pop("assignee")
                if _text(row.get("assignee")) and wanted != (obj.assignee if obj else None):
                    not_assigned += 1
            before = {"assignee_id": obj.assignee_id, "status": obj.status} if obj else None
            if obj is None:
                values["created_by"] = user
            obj, created = upsert("Tasks", obj, Task, values, n)
            task_alerts.append((obj, before))
            if code:
                tasks_by_code[code.lower()] = obj
        if not_assigned:
            reader.warnings.insert(0, f"Only the project owner can assign tasks, so the Owner column on the Tasks "
                                      f"sheet was not applied ({not_assigned} task{'s' if not_assigned != 1 else ''}).")

        # Risks
        for n, row in _rows(wb, "Risks", SHEETS["Risks"], reader):
            w = lambda attr: reader.where("Risks", n, _col("Risks", attr))  # noqa: E731
            title = _text(row.get("title"))[:255]
            if not title:
                reader.warnings.append(f"Risks row {n}: no Title — skipped.")
                continue
            values = {
                "title": title, "description": _text(row.get("description")),
                "probability": reader.choice(row.get("probability"), w("probability"), Risk.Level.choices,
                                             Risk.Level.MEDIUM),
                "impact": reader.choice(row.get("impact"), w("impact"), Risk.Level.choices, Risk.Level.MEDIUM),
                "status": reader.choice(row.get("status"), w("status"), Risk.Status.choices, Risk.Status.OPEN),
                "owner": person(row.get("owner"), w("owner")), "mitigation": _text(row.get("mitigation")),
            }
            upsert("Risks", existing(Risk, row.get("id"), w("id")), Risk, values, n)

        # Issues
        for n, row in _rows(wb, "Issues", SHEETS["Issues"], reader):
            w = lambda attr: reader.where("Issues", n, _col("Issues", attr))  # noqa: E731
            title = _text(row.get("title"))[:255]
            if not title:
                reader.warnings.append(f"Issues row {n}: no Title — skipped.")
                continue
            task = None
            task_ref = _text(row.get("task"))
            if task_ref:
                task = tasks_by_code.get(task_ref.lower())
                if task is None and task_ref.isdigit() and not creating:
                    task = Task.objects.filter(project=project, pk=int(task_ref)).first()
                if task is None:
                    reader.warnings.append(f"{w('task')}: no task with code '{task_ref}' — left empty.")
            obj = existing(Issue, row.get("id"), w("id"))
            values = {
                "title": title, "description": _text(row.get("description")),
                "severity": reader.choice(row.get("severity"), w("severity"), Issue.Severity.choices,
                                          Issue.Severity.MEDIUM),
                "status": reader.choice(row.get("status"), w("status"), Issue.Status.choices, Issue.Status.OPEN),
                "owner": person(row.get("owner"), w("owner")), "task": task,
            }
            if obj is None:
                values["reported_by"] = user
            upsert("Issues", obj, Issue, values, n)

        if reader.errors:
            raise WorkbookError(reader.errors[:50])  # leaving the atomic block rolls everything back

        total = sum(v["created"] + v["updated"] for v in summary.values())
        if total:
            activity.log(project, user, "imported", entity_type="workbook",
                         label=", ".join(f"{k}: {v['created']} new, {v['updated']} updated"
                                         for k, v in summary.items() if v["created"] or v["updated"]))

        def send_alerts():
            for task, before in task_alerts:
                if before is None:
                    alerts.on_task_created(task, user)
                else:
                    alerts.on_task_updated(task, before, user)
            for m in project.milestones.filter(is_done=True).exclude(id__in=done_before):
                alerts.on_milestone_done(m, user)

        transaction.on_commit(send_alerts)

    return project, {"summary": summary, "warnings": reader.warnings[:100], "created_project": creating}
