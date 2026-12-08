import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, inject, input } from '@angular/core';
import {
  Activity, AtSign, Ban, Bell, Bug, Calendar, Check, ChevronDown, ChevronRight, CircleCheck, CircleX, Clock,
  CloudOff, Columns3, Download, FileText, Flag, Folder, FolderPlus, GripVertical, Inbox, Info, IterationCw,
  LayoutDashboard, List, Lock, LogOut, Menu, MessageSquare, Moon, Palette, Plus, Printer, RefreshCw, Search,
  SearchX, Settings, Sun, SunMoon, Target, TriangleAlert, Upload, User, Users, X,
  type IconNode,
} from 'lucide';

/**
 * Icons come from Lucide only (ByteSphere UI standard, iconography.md). Names are the app's own
 * short names so templates don't depend on Lucide's naming. Sizes: 16 inline, 20 in navigation.
 */
const ICONS: Record<string, IconNode> = {
  activity: Activity,
  alert: TriangleAlert,
  at: AtSign,
  ban: Ban,
  bell: Bell,
  board: Columns3,
  bug: Bug,
  calendar: Calendar,
  check: Check,
  'check-circle': CircleCheck,
  'chevron-down': ChevronDown,
  'chevron-right': ChevronRight,
  clock: Clock,
  'cloud-off': CloudOff,
  contrast: SunMoon,
  dashboard: LayoutDashboard,
  download: Download,
  file: FileText,
  flag: Flag,
  folder: Folder,
  'folder-plus': FolderPlus,
  grip: GripVertical,
  inbox: Inbox,
  info: Info,
  list: List,
  lock: Lock,
  logout: LogOut,
  menu: Menu,
  message: MessageSquare,
  moon: Moon,
  palette: Palette,
  plus: Plus,
  printer: Printer,
  refresh: RefreshCw,
  search: Search,
  'search-x': SearchX,
  settings: Settings,
  sprint: IterationCw,
  sun: Sun,
  target: Target,
  user: User,
  users: Users,
  x: X,
  'x-circle': CircleX,
};

const SVG_NS = 'http://www.w3.org/2000/svg';

@Component({
  selector: 'app-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    [attr.stroke-width]="stroke()" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"></svg>`,
  styles: `:host { display: inline-flex; flex: none; line-height: 0; } svg { display: block; }`,
})
export class Icon {
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  name = input.required<string>();
  size = input(16);
  stroke = input(2);

  constructor() {
    // Build the shapes with DOM APIs from Lucide's data: no innerHTML, nothing to sanitize.
    afterRenderEffect(() => {
      const svg = this.host.nativeElement.querySelector('svg');
      if (!svg) return;
      svg.replaceChildren();
      const node = ICONS[this.name()];
      if (!node) return;
      const [, , children = []] = node as unknown as [string, unknown, [string, Record<string, string>][]];
      for (const [tag, attrs] of children) {
        const el = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
        svg.appendChild(el);
      }
    });
  }
}
