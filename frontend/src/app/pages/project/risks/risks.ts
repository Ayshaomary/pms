import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { ApiService } from '../../../core/api.service';
import { LEVELS, RISK_STATUSES, errorMessage, label, levelLabel } from '../../../core/labels';
import { Risk, RiskStatus } from '../../../core/models';
import { ProjectContext } from '../../../core/project-context';
import { UiService } from '../../../core/ui.service';
import { Icon } from '../../../shared/icon';
import { Modal } from '../../../shared/modal';
import { cleanPayload, initials } from '../../../shared/util';

type StatusFilter = 'active' | RiskStatus | 'all';

@Component({
  selector: 'app-risks',
  imports: [FormsModule, Modal, Icon],
  templateUrl: './risks.html',
  styleUrl: './risks.css',
})
export class RisksPage implements OnInit {
  private api = inject(ApiService);
  ctx = inject(ProjectContext);
  private ui = inject(UiService);
  label = label;
  levelLabel = levelLabel;
  initials = initials;
  levels = LEVELS;
  statuses = RISK_STATUSES;
  /** Matrix rows top→bottom (high probability first), columns left→right (low impact first). */
  matrixRows = [3, 2, 1];
  matrixCols = [1, 2, 3];

  all = signal<Risk[]>([]);
  loading = signal(true);
  status = signal<StatusFilter>('active');
  cell = signal<{ p: number; i: number } | null>(null);
  editing = signal<(Partial<Risk> & { title: string }) | null>(null);
  formError = signal<string | null>(null);

  private active = (r: Risk) => r.status !== 'closed';

  /** Open/monitoring risks counted per probability×impact cell. */
  matrix = computed(() => {
    const counts = new Map<string, number>();
    for (const r of this.all().filter(this.active)) {
      const k = `${r.probability}-${r.impact}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
  });

  pills = computed(() => {
    const list = this.all();
    return [
      { key: 'active' as StatusFilter, label: 'Active', count: list.filter(this.active).length },
      { key: 'open' as StatusFilter, label: 'Open', count: list.filter((r) => r.status === 'open').length },
      { key: 'monitoring' as StatusFilter, label: 'Monitoring', count: list.filter((r) => r.status === 'monitoring').length },
      { key: 'closed' as StatusFilter, label: 'Closed', count: list.filter((r) => r.status === 'closed').length },
      { key: 'all' as StatusFilter, label: 'All', count: list.length },
    ];
  });

  risks = computed(() => {
    const s = this.status();
    const c = this.cell();
    return this.all()
      .filter((r) => (s === 'all' ? true : s === 'active' ? this.active(r) : r.status === s))
      .filter((r) => !c || (r.probability === c.p && r.impact === c.i))
      .sort((a, b) => b.score - a.score || a.id - b.id);
  });

  highCount = computed(() => this.all().filter((r) => this.active(r) && r.score >= 6).length);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.api.risks(this.ctx.id()).list().subscribe({
      next: (r) => {
        this.all.set(r);
        this.loading.set(false);
      },
      error: (e) => {
        this.ui.error(errorMessage(e));
        this.loading.set(false);
      },
    });
  }

  count(p: number, i: number): number {
    return this.matrix().get(`${p}-${i}`) ?? 0;
  }

  zone(score: number): 'high' | 'medium' | 'low' {
    return score >= 6 ? 'high' : score >= 3 ? 'medium' : 'low';
  }

  previewScore(e: Partial<Risk>): number {
    return (e.probability ?? 2) * (e.impact ?? 2);
  }

  zoneHint(score: number): string {
    const z = this.zone(score);
    return z === 'high' ? 'High: plan a mitigation and review it often' : z === 'medium' ? 'Medium: keep monitoring' : 'Low';
  }

  toggleCell(p: number, i: number): void {
    const c = this.cell();
    this.cell.set(c && c.p === p && c.i === i ? null : { p, i });
    if (this.status() === 'closed') this.status.set('active');
  }

  edit(r: Risk | null): void {
    this.formError.set(null);
    this.editing.set(r ? { ...r } : { title: '', description: '', probability: 2, impact: 2, status: 'open', owner: null, mitigation: '' });
  }

  save(): void {
    const e = this.editing();
    if (!e) return;
    const res = this.api.risks(this.ctx.id());
    const body = cleanPayload({
      title: e.title, description: e.description, probability: e.probability, impact: e.impact,
      status: e.status, owner: e.owner, mitigation: e.mitigation,
    });
    (e.id ? res.update(e.id, body) : res.create(body)).subscribe({
      next: () => {
        this.editing.set(null);
        this.load();
        this.ui.success(e.id ? 'Risk saved' : 'Risk added');
      },
      error: (err) => this.formError.set(errorMessage(err)),
    });
  }

  async remove(id: number): Promise<void> {
    const ok = await this.ui.confirm({ title: 'Delete risk?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    this.api.risks(this.ctx.id()).remove(id).subscribe({
      next: () => {
        this.editing.set(null);
        this.load();
        this.ui.success('Risk deleted');
      },
      error: (err) => this.formError.set(errorMessage(err)),
    });
  }
}
