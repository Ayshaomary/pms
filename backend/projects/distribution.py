"""Import a developer task distribution written in Word (.docx).

A distribution document says who does what, in which sprint, by when. PMS recognises its parts by
their table headers rather than by a fixed template, so documents laid out differently still import:

- a team table (Developer | Role …) names the developers;
- a sprint schedule (Sprint | Dates | Goal / Focus | Milestone) gives sprint dates, goals, milestones;
- task tables (ID | Task | SP | Sprint | Start | Due | Owner | Status …) list tasks. Without an
  Owner column the developer is taken from the heading above ("Haroon Ahmed (Backend Developer)");
  without a Sprint column, the sprint is;
- sprint tables (Developer | Tasks | SP) list each developer's tasks for the sprint named in the
  heading above, one task per line, e.g. "E1-05 Core DB schema (8 SP)";
- two-column detail tables (Field | Detail) under a task heading ("E1-01  Project setup & CI/CD")
  add the user story and acceptance criteria as the task's description, and its priority.

Anything else (workload summaries, ceremonies, notes) is ignored. A task listed in several tables is
merged by its ID. Dates without a year ("24 Nov") take the year of the project's start date.

Developers are matched to project members by full name, username, email or (when unique) first name.
Tasks for someone who isn't a member are left unassigned and reported, so after inviting them the
document can simply be imported again. Only the project owner assigns tasks: when anyone else
imports, developers are matched and listed but no task is assigned.

The document is the plan, the tracker is the progress. Importing again updates titles, story
points, sprints, owners and dates, but never resets the Status or % Done of a task that exists.
Tasks are matched by ID (code), sprints by number ("Sprint 1" = "S1"), milestones by name.
"""

import re
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass, field
from datetime import date, timedelta

from django.db import transaction
from django.utils import timezone

from notifications import service as alerts

from . import activity
from .models import Membership, Milestone, Sprint, Task
from .permissions import can_assign_tasks, get_membership
from .workbook import MAX_BYTES, WorkbookError

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
DOCUMENT = "word/document.xml"
MAX_XML_BYTES = 40 * 1024 * 1024  # uncompressed document.xml (guards against zip bombs)
DETECTED = "Developer task distribution (Word document)"
SUMMARY_KEYS = ("sprints", "milestones", "tasks", "risks", "issues")

NOT_A_DISTRIBUTION = (
    "No task list was found in this Word document. PMS reads tables with task IDs and titles "
    "(e.g. ID | Task | SP | Sprint | Due | Owner), or a Developer | Tasks table for each sprint."
)


def sniff(upload):
    """'docx', 'xlsx' or None, judged by the file's contents rather than its name."""
    try:
        upload.seek(0)
        with zipfile.ZipFile(upload) as z:
            names = set(z.namelist())
    except (zipfile.BadZipFile, OSError, ValueError, EOFError):
        return None
    finally:
        upload.seek(0)
    if DOCUMENT in names:
        return "docx"
    if "xl/workbook.xml" in names:
        return "xlsx"
    return None


# ---------------------------------------------------------------- text helpers

def _clean(s):
    return re.sub(r"\s+", " ", s or "").strip()


def _key(s):
    """Header / label key: lower case, no parenthetical notes, letters and digits only."""
    return re.sub(r"[^a-z0-9%#]", "", re.sub(r"\(.*?\)", "", s or "").lower())


def _int(s):
    m = re.search(r"\d+", s or "")
    return int(m.group()) if m else None


# Task IDs: E1-05, FR-2.1, PES-12, US12. STRICT (with a separator) is safe to find mid-sentence.
CODE = r"(?:[A-Z][A-Za-z0-9]{0,9}[-_.]\d+(?:[-_.]\d+)*|[A-Z]{1,5}\d+(?:\.\d+)*)"
CODE_STRICT = r"[A-Z][A-Za-z0-9]{0,9}[-_.]\d+(?:[-_.]\d+)*"
SP_NOTE = r"(?i:\d+\s*(?:sp|pts?|points?|story\s*points?))"
TASK_LINE = re.compile(
    rf"^\s*(?:[•\-–*]\s*)?(?P<code>{CODE})\s*[:\-–—.)]?\s+(?P<title>.+?)"
    rf"(?:\s*[(\[]\s*(?P<sp>{SP_NOTE})\s*[)\]]|\s+[-–—]\s*(?P<sp2>{SP_NOTE}))?\s*[.;,]?\s*$"
)
HEADING_TASK = re.compile(rf"^\s*(?P<code>{CODE})\s*[:\-–—.]?\s+(?P<title>.+)$")

SPRINT_LABEL = re.compile(r"^\s*(?:sprint|iteration|iter|s)\s*[-#]?\s*0*(\d+)\b", re.I)
SPRINT_IN_TEXT = re.compile(r"\b(?:sprint|iteration)\s*[-#]?\s*0*(\d+)\b", re.I)
NO_SPRINT = {"", "-", "–", "—", "tbd", "tba", "na", "none", "backlog", "unplanned"}
RELEASE_ROW = re.compile(r"release|go[- ]?live|launch|deploy", re.I)

PLACEHOLDER = re.compile(r"^(?:dev|developer|engineer|member|programmer)\.?\s*#?\s*0*(\d+)$", re.I)
NOBODY = re.compile(r"^(?:-|–|—|tbd|tba|n/?a|none|unassigned|all\b.*|everyone|whole team|the team|team)$", re.I)

STATUS = {
    **dict.fromkeys(["done", "complete", "completed", "closed", "finished", "resolved"], Task.Status.DONE),
    **dict.fromkeys(["inprogress", "wip", "ongoing", "started", "doing", "review", "inreview", "testing",
                     "active"], Task.Status.IN_PROGRESS),
    **dict.fromkeys(["blocked", "onhold", "stuck", "waiting"], Task.Status.BLOCKED),
    **dict.fromkeys(["notstarted", "todo", "open", "new", "planned", "pending", "backlog"], Task.Status.NOT_STARTED),
}
PRIORITY = re.compile(r"\b(critical|urgent|highest|high|medium|moderate|normal|lowest|low|minor)\b", re.I)
PRIORITY_VALUE = {
    **dict.fromkeys(["critical", "urgent", "highest", "high"], Task.Priority.HIGH),
    **dict.fromkeys(["medium", "moderate", "normal"], Task.Priority.MEDIUM),
    **dict.fromkeys(["lowest", "low", "minor"], Task.Priority.LOW),
}


def _status(s):
    return STATUS.get(_key(s))


def _priority(s):
    m = PRIORITY.search(s or "")
    return PRIORITY_VALUE[m.group(1).lower()] if m else None


def _pkey(name):
    """Key for comparing people: case, spacing and punctuation ignored; 'Dev 03' = 'Developer 3'."""
    s = re.sub(r"\s+", " ", re.sub(r"[^\w@.+\- ]", " ", name or "")).strip().lower()
    m = PLACEHOLDER.match(s)
    return f"developer {int(m.group(1))}" if m else s


def _person(text):
    """The (first) person named in an owner cell: 'Developer 03 with Developer 02' → 'Developer 03'."""
    s = _clean(re.sub(r"\(.*?\)", " ", text or ""))
    if not s or NOBODY.match(s):
        return ""
    s = re.split(r"\s+(?:with|and|&|\+)\s+|[,;/]", s, maxsplit=1)[0]
    return _clean(s).strip(" -–—:·")


def _sprint_key(text):
    """Sprint 1, S1, Iteration 01 → 1. Other names → the name in lower case. Blank / TBD → None."""
    s = _clean(text)
    m = SPRINT_LABEL.match(s)
    if m:
        return int(m.group(1))
    return None if _key(s) in NO_SPRINT else s.lower()


# ---------------------------------------------------------------- dates

MONTH_NAMES = ("january|february|march|april|may|june|july|august|september|october|november|december|"
               "jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec")
MONTHS = {m: i for i, m in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct",
                                     "nov", "dec"), start=1)}
DATE = re.compile(
    rf"(?P<iso>\b(?P<iy>\d{{4}})-(?P<im>\d{{1,2}})-(?P<id>\d{{1,2}})\b)"
    rf"|(?P<dmy>\b(?P<dd>\d{{1,2}})(?:st|nd|rd|th)?\s+(?P<dm>{MONTH_NAMES})(?:\.|\b)(?:,?\s+(?P<dy>\d{{4}})\b)?)"
    rf"|(?P<mdy>\b(?P<mm>{MONTH_NAMES})\.?\s+(?P<md>\d{{1,2}})(?:st|nd|rd|th)?\b(?:,?\s+(?P<my>\d{{4}})\b)?)"
    rf"|(?P<num>\b(?P<nd>\d{{1,2}})/(?P<nm>\d{{1,2}})/(?P<ny>\d{{4}})\b)",
    re.I,
)
DAY_RANGE = re.compile(rf"\b(\d{{1,2}})\s*[–—-]\s*(\d{{1,2}})\s+({MONTH_NAMES})\b", re.I)


def _mkdate(y, m, d):
    try:
        return date(y, m, d)
    except ValueError:
        return None


def _from_match(m, anchor):
    if m.group("iso"):
        return _mkdate(int(m.group("iy")), int(m.group("im")), int(m.group("id")))
    if m.group("num"):  # day first, as in the rest of PMS
        return _mkdate(int(m.group("ny")), int(m.group("nm")), int(m.group("nd")))
    day, mon, year = (m.group("dd"), m.group("dm"), m.group("dy")) if m.group("dmy") else \
        (m.group("md"), m.group("mm"), m.group("my"))
    month = MONTHS[mon.lower()[:3]]
    if year:
        return _mkdate(int(year), month, int(day))
    guess = _mkdate(anchor.year, month, int(day))
    if guess and guess < anchor - timedelta(days=120):  # "5 Jan" in a plan that starts in November
        guess = _mkdate(anchor.year + 1, month, int(day))
    return guess


def _dates(text, anchor):
    text = DAY_RANGE.sub(r"\1 \3 – \2 \3", text or "")  # "16–17 Nov" → "16 Nov – 17 Nov"
    return [d for d in (_from_match(m, anchor) for m in DATE.finditer(text)) if d]


def _date(text, anchor):
    found = _dates(text, anchor)
    return found[0] if found else None


def _range(text, anchor):
    found = _dates(text, anchor)
    if not found:
        return None, None
    start, end = found[0], found[-1]
    if end < start:
        end = _mkdate(end.year + 1, end.month, end.day) or end
    return start, end


def _project_dates(lines):
    """Start / end / release dates stated with a full year, e.g. 'Release date: 30 December 2026'."""
    found = {}
    for line in lines:
        pos = 0
        for m in DATE.finditer(line):
            explicit = m.group("iso") or m.group("num") or m.group("dy") or m.group("my")
            label = line[max(pos, m.start() - 40):m.start()].lower()
            pos = m.end()
            if not explicit:
                continue
            if re.search(r"\brelease|\bgo[- ]?live|\blaunch", label):
                what = "release"
            elif re.search(r"\bstart|\bkick|\bbegin|\bcommenc", label):
                what = "start"
            elif re.search(r"\b(?:end|finish|close)\b", label):
                what = "end"
            else:
                continue
            found.setdefault(what, _from_match(m, date.today()))
    return {k: v for k, v in found.items() if v}


def _first_dated(lines):
    for line in lines:
        for m in DATE.finditer(line):
            if m.group("iso") or m.group("num") or m.group("dy") or m.group("my"):
                d = _from_match(m, date.today())
                if d:
                    return d
    return None


# ---------------------------------------------------------------- reading the .docx

def _para_text(p):
    out = []
    for r in p.iter(W + "r"):
        for c in r:
            if c.tag == W + "t":
                out.append(c.text or "")
            elif c.tag == W + "tab":
                out.append(" ")
            elif c.tag in (W + "br", W + "cr"):
                out.append("\n")
    return "".join(out)


def _heading_level(p):
    """0 for the document title, 1, 2, 3 … for headings, None for body text."""
    ppr = p.find(W + "pPr")
    if ppr is None:
        return None
    style = ppr.find(W + "pStyle")
    name = (style.get(W + "val") if style is not None else "") or ""
    m = re.search(r"heading\s*(\d)", name, re.I)
    if m:
        return int(m.group(1))
    if name.lower() == "title":
        return 0
    outline = ppr.find(W + "outlineLvl")
    val = outline.get(W + "val") if outline is not None else ""
    return int(val) + 1 if val and val.isdigit() and int(val) < 9 else None


def _cells(tr):
    """A table row as a list of cells, each a list of lines. Merged cells keep later columns aligned."""
    cells = []
    for child in tr:
        if child.tag == W + "tc":
            tcs = [child]
        elif child.tag == W + "sdt":
            tcs = list(child.iter(W + "tc"))
        else:
            continue
        for tc in tcs:
            lines = []
            for p in tc.iter(W + "p"):
                lines += [_clean(s) for s in _para_text(p).split("\n") if s.strip()]
            cells.append(lines)
            span = tc.find(f"{W}tcPr/{W}gridSpan")
            n = span.get(W + "val") if span is not None else "1"
            cells += [[] for _ in range(int(n) - 1 if n and n.isdigit() else 0)]
    return cells


@dataclass
class _Table:
    rows: list        # rows → cells → lines
    heading: str      # the nearest heading above the table
    near: list        # paragraphs between that heading and the table, closest first


def _document_xml(upload):
    try:
        upload.seek(0)
        with zipfile.ZipFile(upload) as z:
            info = z.getinfo(DOCUMENT)
            if info.file_size > MAX_XML_BYTES:
                raise WorkbookError(["The Word document is too large to read."])
            return z.read(info)
    except KeyError:
        raise WorkbookError(["This file isn't a Word (.docx) document."])
    except (zipfile.BadZipFile, OSError, ValueError, EOFError):
        raise WorkbookError(["This isn't a readable Word (.docx) file."])


def _blocks(xml):
    """Paragraphs (level, text), tables with their context, and every line of text in order."""
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        raise WorkbookError(["This Word document is damaged and can't be read."])
    body = root.find(W + "body")
    paras, tables, lines = [], [], []
    state = {"heading": "", "near": []}

    def walk(parent):
        for el in parent:
            if el.tag == W + "p":
                text = _clean(_para_text(el))
                if not text:
                    continue
                level = _heading_level(el)
                paras.append((level, text))
                lines.append(text)
                if level is not None:
                    state["heading"], state["near"] = text, []
                else:
                    state["near"].insert(0, text)
            elif el.tag == W + "tbl":
                rows = [r for r in (_cells(tr) for tr in el.findall(W + "tr")) if any(r)]
                if rows:
                    tables.append(_Table(rows, state["heading"], state["near"][:3]))
                    lines.extend(" | ".join(" ".join(c) for c in row) for row in rows)
                state["near"] = []
            elif el.tag in (W + "sdt", W + "sdtContent", W + "customXml"):
                walk(el)

    if body is not None:
        walk(body)
    return paras, tables, lines


# ---------------------------------------------------------------- recognising tables

HEADERS = {
    "code": ("id", "code", "taskid", "ref", "key", "ticket", "storyid", "reqid", "no", "#", "taskno", "taskcode"),
    "title": ("task", "title", "taskname", "tasktitle", "name", "summary", "story", "deliverable", "feature",
              "backlogitem"),
    "tasks": ("tasks", "assignedtasks", "stories", "backlogitems", "workitems", "taskids"),
    "owner": ("owner", "assignee", "developer", "assignedto", "dev", "responsible", "member", "engineer",
              "teammember", "person", "who"),
    "role": ("role", "position", "responsibility", "responsibilities"),
    "sp": ("sp", "storypoints", "storypoint", "points", "pts", "estimate", "effort"),
    "sprint": ("sprint", "iteration"),
    "dates": ("dates", "date", "period", "window", "timeline"),
    "start": ("start", "startdate", "begin", "from"),
    "due": ("due", "duedate", "end", "enddate", "finish", "deadline", "to"),
    "status": ("status", "state"),
    "priority": ("priority", "prio"),
    "goal": ("goal", "focus", "sprintgoal", "objective", "scope", "theme"),
    "milestone": ("milestone", "milestones"),
    "description": ("description", "details", "notes", "userstory"),
}
FIELD_OF = {alias: f for f, aliases in HEADERS.items() for alias in aliases}


def _columns(row):
    cols = {}
    for i, cell in enumerate(row):
        f = FIELD_OF.get(_key(" ".join(cell)))
        if f and f not in cols:
            cols[f] = i
    return cols


def _kind(cols):
    has = cols.keys()
    if "code" in has and "title" in has:
        return "tasks"
    if "title" in has and "role" not in has and has & {"owner", "sp", "sprint", "due"}:
        return "tasks"
    if "owner" in has and "tasks" in has:
        return "grouped"
    if "role" in has and has & {"owner", "title"}:
        return "team"
    if "sprint" in has and has & {"dates", "start", "due", "goal"}:
        return "schedule"
    return None


def _classify(rows):
    """(kind, columns, header row index). The header is one of the first three rows."""
    for i, row in enumerate(rows[:3]):
        cols = _columns(row)
        kind = _kind(cols)
        if kind:
            return kind, cols, i
    return None, {}, 0


def _cell(row, i, sep=" "):
    return sep.join(row[i]) if i is not None and i < len(row) else ""


def _is_total(row):
    first = next((" ".join(c) for c in row if c), "")
    return bool(re.match(r"(?:sprint\s+|grand\s+)?(?:total|sum|overall)\b", first, re.I))


# ---------------------------------------------------------------- the parsed document

@dataclass
class _Task:
    code: str = ""
    title: str = ""
    sp: int = None
    sprint: object = None   # sprint key
    start: date = None
    due: date = None
    owner: str = ""
    status: str = None
    priority: str = None
    description: str = ""

    def merge(self, **values):
        """The first table to give a value wins; later tables only fill gaps."""
        for k, v in values.items():
            if v not in (None, "") and getattr(self, k) in (None, ""):
                setattr(self, k, v)


@dataclass
class _Sprint:
    name: str
    order: int
    start: date = None
    end: date = None
    goal: str = ""


@dataclass
class Distribution:
    name: str = ""
    code: str = ""
    dates: dict = field(default_factory=dict)       # start / end / release
    sprints: dict = field(default_factory=dict)     # sprint key → _Sprint
    milestones: list = field(default_factory=list)  # (name, due, sprint key)
    tasks: dict = field(default_factory=dict)       # code (or title) → _Task
    people: dict = field(default_factory=dict)      # person key → [name as written, role]
    warnings: list = field(default_factory=list)

    def person(self, name, role=""):
        if name:
            entry = self.people.setdefault(_pkey(name), [name, ""])
            entry[1] = entry[1] or role

    def sprint(self, label, start=None, end=None, goal=""):
        key = _sprint_key(label)
        if key is None:
            return None
        s = self.sprints.get(key)
        if s is None:
            if isinstance(key, int):
                s = _Sprint(f"S{key}", key)
            else:
                s = _Sprint(_clean(label)[:50], len(self.sprints))
            self.sprints[key] = s
        s.start, s.end, s.goal = s.start or start, s.end or end, s.goal or goal
        return key

    def task(self, code, title, **values):
        code, title = _clean(code)[:30], _clean(title)[:255]
        if code.isdigit():  # a row number, not an ID
            code = ""
        key = code.upper() if code else (f"title:{title.lower()}" if title else None)
        if key is None:
            return
        t = self.tasks.setdefault(key, _Task(code=code))
        owner = values.get("owner")
        if owner and t.owner and _pkey(owner) != _pkey(t.owner):
            self.warnings.append(f"{code or title}: the document gives it to both {t.owner} and {owner} "
                                 f"— used {t.owner}.")
        t.merge(title=title, **values)


def _heading_person(text):
    """'Haroon Ahmed (Backend Developer)' → 'Haroon Ahmed'; 'Developer 01 – Backend …' → 'Developer 01'."""
    s = re.sub(r"^\s*(?:\d+(?:\.\d+)*\.?|[A-Z]\.|appendix\s+\w+\.?)\s+", "", text or "", flags=re.I)
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.split(r"\s+[–—-]\s+|\s*[·|:]\s*", s)[0]
    s = re.sub(r"^(?:tasks?|work|assignments?)\s+(?:for|of)\s+", "", s, flags=re.I)
    s = re.sub(r"['’]s\s+(?:tasks?|work|assignments?)\b.*$", "", s, flags=re.I)
    return _clean(s)


DIST_WORDS = re.compile(r"\b(?:developer|development|dev|team|project)?\s*(?:task|work)s?\s*"
                        r"(?:distribution|allocation|assignments?|breakdown|split)\b", re.I)


def _name_guess(paras, filename):
    """Project name and code for a new project, from the document title (or the file name)."""
    candidates = []
    for level in (0, 1):
        idx = next((i for i, (lvl, _) in enumerate(paras) if lvl == level), None)
        if idx is not None:
            candidates.append(paras[idx][1])
            if idx > 0 and len(paras[idx - 1][1]) <= 80:
                candidates.append(paras[idx - 1][1])
            break
    stem = re.sub(r"\s*\(\d+\)$", "", re.sub(r"\.[^.]+$", "", filename or ""))
    candidates.append(stem.replace("_", " "))
    name = next((n for n in (_clean(DIST_WORDS.sub(" ", c)).strip(" -–—:|·") for c in candidates) if n), "")
    code = ""
    m = re.search(r"\(([A-Z][A-Z0-9]{1,9})\)", name)
    if m:
        code, name = m.group(1), _clean(name[:m.start()] + name[m.end():]) or m.group(1)
    elif re.fullmatch(r"[A-Z][A-Z0-9-]{1,9}", name):
        code = name
    if name.isupper() and " " in name:
        name = name.title()
    return name[:200], code[:20]


def _milestone(text, default_due, sprint, anchor):
    text = _clean(text)
    if not text or _key(text) in NO_SPRINT:
        return None
    due = _date(text, anchor) or default_due
    name = re.sub(r"\s*\([^)]*\)\s*$", "", text) if re.search(r"\([^)]*\d[^)]*\)\s*$", text) else text
    return (name[:200], due, sprint) if name else None


def parse(upload, is_person=lambda name: False, fallback=None, filename=""):
    """Read a distribution document into a `Distribution` (nothing is saved)."""
    paras, tables, lines = _blocks(_document_xml(upload))
    doc = Distribution()
    doc.dates = _project_dates(lines)
    anchor = doc.dates.get("start") or _first_dated(lines) or fallback or timezone.localdate()
    doc.name, doc.code = _name_guess(paras, filename)
    found = [(t, *_classify(t.rows)) for t in tables]

    # Pass 1: who is on the team (so headings naming a developer can be recognised).
    for t, kind, cols, hdr in found:
        col = cols.get("owner", cols.get("title") if kind == "team" else None)
        if kind not in ("team", "grouped", "tasks") or col is None:
            continue
        for row in t.rows[hdr + 1:]:
            if not _is_total(row):
                doc.person(_person(_cell(row, col)), _cell(row, cols.get("role")) if kind == "team" else "")

    def known(name):
        return bool(name) and (_pkey(name) in doc.people or bool(PLACEHOLDER.match(name)) or is_person(name))

    def context_sprint(t):
        for text in [t.heading] + t.near:
            m = SPRINT_IN_TEXT.search(text)
            if m:
                start, end = _range(text, anchor) if text == t.heading else (None, None)
                return doc.sprint(m.group(0), start, end)
        return None

    def context_owner(t):
        for text in [t.heading] + t.near:
            name = _heading_person(text)
            if known(name):
                doc.person(name)
                return name
        return ""

    # Pass 2: sprints, milestones and tasks, in document order.
    for t, kind, cols, hdr in found:
        rows = [r for r in t.rows[hdr + 1:] if not _is_total(r)]

        if kind == "schedule":
            for row in rows:
                label = _cell(row, cols["sprint"])
                if not label:
                    continue
                if "dates" in cols:
                    start, end = _range(_cell(row, cols["dates"]), anchor)
                else:
                    start, end = _date(_cell(row, cols.get("start")), anchor), _date(_cell(row, cols.get("due")), anchor)
                milestone = _cell(row, cols.get("milestone"))
                if RELEASE_ROW.search(label) and not isinstance(_sprint_key(label), int):
                    ms = _milestone(milestone or label, end or start, None, anchor)
                else:
                    key = doc.sprint(label, start, end, _cell(row, cols.get("goal")))
                    ms = _milestone(milestone, end, key, anchor) if key is not None else None
                if ms:
                    doc.milestones.append(ms)

        elif kind == "grouped":
            sprint = None if "sprint" in cols else context_sprint(t)
            for row in rows:
                owner = _person(_cell(row, cols["owner"]))
                row_sprint = doc.sprint(_cell(row, cols["sprint"])) if "sprint" in cols else sprint
                items = []
                for line in row[cols["tasks"]] if cols["tasks"] < len(row) else []:
                    for part in re.split(rf"[,;]?\s+(?={CODE_STRICT}\s)", line):
                        m = TASK_LINE.match(part)
                        if m:
                            items.append((m.group("code"), m.group("title"), _int(m.group("sp") or m.group("sp2"))))
                row_sp = _int(_cell(row, cols.get("sp")))
                for code, title, sp in items:
                    if sp is None and len(items) == 1:
                        sp = row_sp
                    doc.task(code, title, sp=sp, sprint=row_sprint, owner=owner)

        elif kind == "tasks":
            owner_ctx = "" if "owner" in cols else context_owner(t)
            sprint_ctx = None if "sprint" in cols else context_sprint(t)
            for row in rows:
                code_lines = row[cols["code"]] if "code" in cols and cols["code"] < len(row) else []
                code = code_lines[0] if code_lines else ""
                title = _cell(row, cols.get("title"))
                if not code and title:
                    m = TASK_LINE.match(title)
                    if m:
                        code, title = m.group("code"), m.group("title")
                if not (code or title):
                    continue
                doc.task(
                    code, title,
                    sp=_int(_cell(row, cols.get("sp"))),
                    sprint=doc.sprint(_cell(row, cols["sprint"])) if "sprint" in cols else sprint_ctx,
                    start=_date(_cell(row, cols.get("start")), anchor),
                    due=_date(_cell(row, cols.get("due")), anchor),
                    owner=_person(_cell(row, cols["owner"])) if "owner" in cols else owner_ctx,
                    status=_status(_cell(row, cols.get("status"))),
                    priority=_priority(_cell(row, cols.get("priority"))),
                    description=_cell(row, cols.get("description"), "\n"),
                )

        elif kind is None and max(len(r) for r in t.rows) == 2:
            m = HEADING_TASK.match(t.heading)
            if m and (m.group("code").upper() in doc.tasks or re.fullmatch(CODE_STRICT, m.group("code"))):
                _details(doc, m.group("code"), m.group("title"), t.rows, anchor)

    return doc


def _details(doc, code, title, rows, anchor):
    """A 'Field | Detail' table describing one task."""
    values, story, criteria, traces = {}, "", [], []
    for row in rows:
        if len(row) < 2 or not row[0]:
            continue
        label, key, text = " ".join(row[0]), _key(" ".join(row[0])), " ".join(row[1])
        if not text or text in ("-", "–", "—"):
            continue
        if key in ("owner", "assignee", "developer", "assignedto"):
            values["owner"] = _person(text)
        if "point" in key or key in ("sp", "estimate"):
            m = re.search(rf"({SP_NOTE})", text)
            values["sp"] = _int(m.group(1) if m else text)
        if "priority" in key:
            values["priority"] = _priority(text)
        if "sprint" in key:
            m = SPRINT_IN_TEXT.search(text) or SPRINT_LABEL.match(text)
            if m:
                values["sprint"] = doc.sprint(m.group(0))
        if key == "status":
            values["status"] = _status(text)
        if key in ("userstory", "story", "description", "details"):
            story = story or text
        if "acceptance" in key:
            criteria = row[1]
        if key.endswith("trace") or "traceability" in key:
            traces.append(f"{label}: {text}")
    parts = [story]
    if criteria:
        parts.append("Acceptance criteria: " + criteria[0] if len(criteria) == 1
                     else "Acceptance criteria:\n" + "\n".join(f"- {c}" for c in criteria))
    if traces:
        parts.append(" · ".join(traces))
    doc.task(code, title, description="\n\n".join(p for p in parts if p), **values)


# ---------------------------------------------------------------- importing

class _Members:
    """Finds a project member from a name as written in the document."""

    def __init__(self, users):
        self.by_key, firsts = {}, {}
        for u in users:
            names = [u.username, u.email, u.get_full_name()]
            if u.first_name and u.last_name:
                names.append(f"{u.last_name} {u.first_name}")
            for n in names:
                if n and n.strip():
                    self.by_key.setdefault(_pkey(n), u)
            if u.first_name:
                firsts.setdefault(_pkey(u.first_name), []).append(u)
        for k, users_ in firsts.items():
            if len(users_) == 1:
                self.by_key.setdefault(k, users_[0])

    def match(self, name):
        return self.by_key.get(_pkey(name)) if name else None


def _assign(obj, values):
    """Set the given (non-empty) values on obj; return the names of fields that changed."""
    changed = []
    for k, v in values.items():
        if v in (None, "") or getattr(obj, k) == v:
            continue
        setattr(obj, k, v)
        changed.append(k)
    return changed


def _fmt(d):
    return f"{d:%d %b %Y}" if d else "—"


PROJECT_DATES = (("start_date", "start", "window start"), ("end_date", "end", "window end"),
                 ("release_date", "release", "release date"))


def import_distribution(upload, user, project=None):
    """Create a project (project=None) or update one from a developer task distribution (.docx).

    All or nothing: on an error nothing is saved and WorkbookError lists the problems.
    """
    from .serializers import ProjectSerializer  # avoid a circular import

    if upload.size > MAX_BYTES:
        raise WorkbookError([f"The file is larger than {MAX_BYTES // (1024 * 1024)} MB."])
    creating = project is None
    users = [user] if creating else [m.user for m in Membership.objects.filter(project=project).select_related("user")]
    members = _Members(users)
    fallback = project.start_date if project is not None and project.start_date else timezone.localdate()
    doc = parse(upload, is_person=lambda n: members.match(n) is not None, fallback=fallback,
                filename=getattr(upload, "name", ""))
    if not doc.tasks:
        raise WorkbookError([NOT_A_DISTRIBUTION])
    warnings = list(doc.warnings)

    # Project details
    if creating:
        data = {"name": doc.name or "Imported project", "code": doc.code}
        for attr, key, label in PROJECT_DATES:
            d = doc.dates.get(key)
            if d:
                data[attr] = d.isoformat()
        ser = ProjectSerializer(data=data, context={"imported": True})
    else:
        data = {}
        for attr, key, label in PROJECT_DATES:
            d, current = doc.dates.get(key), getattr(project, attr)
            if d and not current:
                data[attr] = d.isoformat()
            elif d and d != current:
                warnings.append(f"The document's {label} is {_fmt(d)} but the project's is {_fmt(current)} "
                                f"— kept the project's. Change it in Team & settings if the plan moved.")
        ser = ProjectSerializer(project, data=data, partial=True, context={"imported": True})
    if not ser.is_valid():
        problems = [f"Project {f.replace('_', ' ')}: {' '.join(str(m) for m in msgs)}" for f, msgs in ser.errors.items()]
        if creating:
            raise WorkbookError(problems)
        warnings += [p + " The project's dates were left as they were." for p in problems]
        ser = None

    summary = {k: {"created": 0, "updated": 0} for k in SUMMARY_KEYS}
    with transaction.atomic():
        if creating:
            project = ser.save(created_by=user)
            Membership.objects.create(project=project, user=user, role=Membership.Role.OWNER)
            activity.log(project, user, "created", project)
        elif ser is not None and data:
            fields = [attr for attr, _, _ in PROJECT_DATES]
            before = activity.snapshot(project, fields)
            ser.save()
            changes = activity.diff(before, activity.snapshot(project, fields))
            if changes:
                activity.log(project, user, "updated", project, changes=changes)

        # Sprints, matched by number ("Sprint 1" = "S1") or name.
        existing = {}
        for s in project.sprints.all():
            existing.setdefault(_sprint_key(s.name), s)
        sprints = {}
        for key, plan in doc.sprints.items():
            start, end = plan.start, plan.end
            if start and end and end < start:
                warnings.append(f"{plan.name}: the document's end date is before its start — dates not set.")
                start = end = None
            obj = existing.get(key)
            if obj is None:
                obj = Sprint.objects.create(project=project, name=plan.name, order=plan.order,
                                            start_date=start, end_date=end, goal=plan.goal)
                summary["sprints"]["created"] += 1
            elif _assign(obj, {"start_date": start, "end_date": end, "goal": plan.goal}):
                if obj.start_date and obj.end_date and obj.end_date < obj.start_date:
                    obj.refresh_from_db()
                    warnings.append(f"{obj.name}: the document's dates don't fit the sprint's — left as they were.")
                else:
                    obj.save()
                    summary["sprints"]["updated"] += 1
            sprints[key] = obj

        # Milestones, matched by name (or by the same sprint and due date, so a renamed one isn't duplicated).
        current = list(project.milestones.all())
        by_name = {_key(m.name): m for m in current}
        for name, due, sprint_key in doc.milestones:
            sprint = sprints.get(sprint_key) if sprint_key is not None else None
            obj = by_name.get(_key(name))
            if obj is None and due:
                same = [m for m in current if m.due_date == due and (sprint is None or m.sprint_id == sprint.id)]
                if len(same) == 1:
                    continue
            if obj is None:
                obj = Milestone.objects.create(project=project, name=name, due_date=due, sprint=sprint,
                                               order=len(current))
                current.append(obj)
                by_name[_key(name)] = obj
                summary["milestones"]["created"] += 1
            elif _assign(obj, {"due_date": due, "sprint": sprint}):
                obj.save()
                summary["milestones"]["updated"] += 1

        # Tasks, matched by code (or, without one, by title). Progress on existing tasks is kept.
        # Only owners assign tasks; for anyone else developers are matched and shown, not assigned.
        can_assign = creating or can_assign_tasks(get_membership(project, user))
        by_code = {t.code.strip().lower(): t for t in project.tasks.exclude(code="")}
        by_title = {t.title.strip().lower(): t for t in project.tasks.filter(code="")}
        counts, unmatched, ownerless, not_assigned, task_alerts = {}, {}, 0, 0, []
        for plan in doc.tasks.values():
            obj = by_code.get(plan.code.lower()) if plan.code else by_title.get(plan.title.lower())
            member = members.match(plan.owner)
            if not can_assign and member is not None and member != (obj.assignee if obj else None):
                not_assigned += 1
            if plan.owner:
                c = counts.setdefault(_pkey(plan.owner), [0, 0, member])
                c[0], c[1] = c[0] + 1, c[1] + (plan.sp or 0)
                if member is None:
                    unmatched.setdefault(_pkey(plan.owner), plan.owner)
            else:
                ownerless += 1
            values = {
                "title": plan.title, "story_points": plan.sp, "priority": plan.priority,
                "sprint": sprints.get(plan.sprint) if plan.sprint is not None else None,
                "start_date": plan.start, "due_date": plan.due, "description": plan.description,
                "assignee": member if can_assign else None,  # None = leave as it is
            }
            if obj is None:
                if not plan.title:
                    warnings.append(f"{plan.code}: no title in the document — skipped.")
                    continue
                obj = Task(project=project, code=plan.code, created_by=user,
                           status=plan.status or Task.Status.NOT_STARTED,
                           **{k: v for k, v in values.items() if v not in (None, "")})
                obj.save()
                summary["tasks"]["created"] += 1
                task_alerts.append((obj, None))
                (by_code if plan.code else by_title)[(plan.code or plan.title).lower()] = obj
            else:
                before = {"assignee_id": obj.assignee_id, "status": obj.status}
                if _assign(obj, values):
                    obj.save()
                    summary["tasks"]["updated"] += 1
                    task_alerts.append((obj, before))

        if not_assigned:
            warnings.insert(0, f"Only the project owner can assign tasks, so {not_assigned} task"
                               f"{'s were' if not_assigned != 1 else ' was'} not assigned to the developers matched "
                               f"below. Ask the owner to import this document to assign them.")
        if unmatched:
            order = [k for k in doc.people if k in unmatched] + [k for k in unmatched if k not in doc.people]
            who = "; ".join(f"{unmatched[k]} ({counts[k][0]} task{'s' if counts[k][0] != 1 else ''}, "
                            f"{counts[k][1]} SP)" for k in order)
            warnings.insert(1 if not_assigned else 0,
                            f"Not project members, so their tasks were left unassigned: {who}. Invite them, or "
                            f"write their PMS username or full name in the document, then import it again.")
        if ownerless:
            warnings.append(f"{ownerless} task{'s have' if ownerless != 1 else ' has'} no developer in the "
                            f"document — left unassigned.")

        total = sum(v["created"] + v["updated"] for v in summary.values())
        if total:
            activity.log(project, user, "imported", entity_type="document",
                         label="Task distribution — " + ", ".join(
                             f"{k}: {v['created']} new, {v['updated']} updated"
                             for k, v in summary.items() if v["created"] or v["updated"]))

        def send_alerts():
            for task, before in task_alerts:
                if before is None:
                    alerts.on_task_created(task, user)
                else:
                    alerts.on_task_updated(task, before, user)

        transaction.on_commit(send_alerts)

    people = []
    for key, (name, role) in doc.people.items():
        n, sp, member = counts.get(key, [0, 0, members.match(name)])
        people.append({"name": name, "role": role, "member": member.username if member else None,
                       "tasks": n, "sp": sp})
    return project, {"summary": summary, "warnings": warnings[:100], "created_project": creating,
                     "detected": DETECTED, "people": people, "assigned": can_assign}
