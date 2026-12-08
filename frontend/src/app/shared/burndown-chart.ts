import { Component, ElementRef, OnDestroy, afterNextRender, computed, input, signal, viewChild } from '@angular/core';

import { fmtDate } from './util';

export interface BurnPoint {
  date: string;
  ideal: number;
  remaining: number | null;
}

/** Burndown: remaining SP (solid) vs the ideal straight line (dashed), with a hover crosshair. */
@Component({
  selector: 'app-burndown-chart',
  template: `
    <div class="legend" aria-hidden="true">
      <span><i class="sw actual"></i>Remaining SP</span>
      <span><i class="sw ideal"></i>Ideal</span>
    </div>
    <div class="wrap" #wrap>
      @if (geom(); as g) {
        <svg [attr.width]="g.w" [attr.height]="g.h" [attr.viewBox]="'0 0 ' + g.w + ' ' + g.h" role="img"
             [attr.aria-label]="'Burndown chart. ' + summary()"
             (pointermove)="onMove($event)" (pointerleave)="hover.set(null)">
          @for (t of g.yTicks; track t.v) {
            <line class="grid" [attr.x1]="g.left" [attr.x2]="g.w - g.right" [attr.y1]="t.y" [attr.y2]="t.y" />
            <text class="tick" [attr.x]="g.left - 8" [attr.y]="t.y + 4" text-anchor="end">{{ t.v }}</text>
          }
          @for (t of g.xTicks; track t.i) {
            <text class="tick" [attr.x]="t.x" [attr.y]="g.h - 8" text-anchor="middle">{{ t.label }}</text>
          }
          @if (g.todayX !== null) {
            <line class="today" [attr.x1]="g.todayX" [attr.x2]="g.todayX" [attr.y1]="g.top" [attr.y2]="g.h - g.bottom" />
            <text class="tick" [attr.x]="g.todayX + 4" [attr.y]="g.top + 10">Today</text>
          }
          <path class="ideal" [attr.d]="g.idealPath" />
          <path class="actual" [attr.d]="g.actualPath" />
          @if (g.last; as l) {
            <circle class="dot" [attr.cx]="l.x" [attr.cy]="l.y" r="4" />
            <!-- Below the dot when it's near the top (where the "Today" label sits); right-aligned near the right edge. -->
            <text class="direct"
                  [attr.x]="l.x > g.w - g.right - 90 ? l.x - 8 : l.x + 8"
                  [attr.y]="l.y < g.top + 28 ? l.y + 20 : l.y - 8"
                  [attr.text-anchor]="l.x > g.w - g.right - 90 ? 'end' : 'start'">{{ l.v }} SP left</text>
          }
          @if (hover(); as h) {
            <line class="cross" [attr.x1]="h.x" [attr.x2]="h.x" [attr.y1]="g.top" [attr.y2]="g.h - g.bottom" />
            @if (h.ry !== null) { <circle class="dot" [attr.cx]="h.x" [attr.cy]="h.ry" r="4" /> }
            <circle class="dot ideal-dot" [attr.cx]="h.x" [attr.cy]="h.iy" r="3.5" />
          }
        </svg>
        @if (hover(); as h) {
          <div class="tip" [style.left.px]="h.tipX" [style.top.px]="g.top">
            <strong>{{ h.date }}</strong>
            <div class="row"><i class="sw actual"></i>Remaining <b class="num">{{ h.remaining ?? '—' }}</b></div>
            <div class="row"><i class="sw ideal"></i>Ideal <b class="num">{{ h.ideal }}</b></div>
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .legend { display: flex; gap: 16px; font-size: 12px; color: var(--text-2); margin-bottom: 6px; }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .sw { display: inline-block; width: 16px; height: 0; border-top: 2px solid var(--series-1); }
    .sw.ideal { border-top: 2px dashed var(--ideal); }
    .wrap { position: relative; width: 100%; min-height: 240px; }
    /* Scales with its box (viewBox), so printing on narrower paper shrinks the chart instead of clipping it. */
    svg { display: block; touch-action: none; width: 100%; max-width: 100%; height: auto; }
    .grid { stroke: var(--grid); stroke-width: 1; }
    .tick { fill: var(--text-3); font-size: 11px; }
    .direct { fill: var(--text); font-size: 12px; font-weight: 600; }
    .ideal { fill: none; stroke: var(--ideal); stroke-width: 2; stroke-dasharray: 5 4; }
    .actual { fill: none; stroke: var(--series-1); stroke-width: 2; stroke-linejoin: round; }
    .dot { fill: var(--series-1); stroke: var(--surface); stroke-width: 2; }
    .ideal-dot { fill: var(--ideal); }
    .today { stroke: var(--border-strong); stroke-width: 1; stroke-dasharray: 2 3; }
    .cross { stroke: var(--text-3); stroke-width: 1; }
    .tip {
      position: absolute; pointer-events: none; background: var(--surface); border: 1px solid var(--border);
      box-shadow: var(--shadow); border-radius: 8px; padding: 8px 10px; font-size: 12px; min-width: 140px;
      display: flex; flex-direction: column; gap: 3px;
    }
    .tip .row { gap: 6px; color: var(--text-2); }
    .tip b { margin-left: auto; color: var(--text); }
    @media print {
      .tip, .cross, .ideal-dot { display: none; }
      .wrap { min-height: 0; }
    }
  `,
})
export class BurndownChart implements OnDestroy {
  points = input.required<BurnPoint[]>();
  today = input<string | null>(null);

  private wrap = viewChild.required<ElementRef<HTMLDivElement>>('wrap');
  private width = signal(0);
  private observer?: ResizeObserver;
  hover = signal<{ x: number; ry: number | null; iy: number; tipX: number; date: string; remaining: number | null; ideal: number } | null>(null);

  constructor() {
    afterNextRender(() => {
      const el = this.wrap().nativeElement;
      this.width.set(el.clientWidth);
      this.observer = new ResizeObserver(() => this.width.set(el.clientWidth));
      this.observer.observe(el);
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  summary = computed(() => {
    const pts = this.points();
    const last = [...pts].reverse().find((p) => p.remaining !== null);
    return last ? `${last.remaining} story points remaining on ${fmtDate(last.date)}.` : 'No progress recorded yet.';
  });

  geom = computed(() => {
    const pts = this.points();
    const w = this.width();
    if (!w || pts.length < 2) return null;
    const h = 240, left = 40, right = 72, top = 12, bottom = 26;
    const max = Math.max(1, ...pts.map((p) => p.ideal), ...pts.map((p) => p.remaining ?? 0));
    const step = niceStep(max / 4);
    const yMax = Math.ceil(max / step) * step;
    const innerW = w - left - right;
    const x = (i: number) => left + (innerW * i) / (pts.length - 1);
    const y = (v: number) => top + (h - top - bottom) * (1 - v / yMax);

    const yTicks = [];
    for (let v = 0; v <= yMax; v += step) yTicks.push({ v, y: y(v) });
    const every = pts.length > 21 ? 7 : pts.length > 10 ? 3 : 1;
    const minGap = 52;
    const xTicks: { i: number; x: number; label: string }[] = [];
    for (let i = 0; i < pts.length; i += every) {
      const px = x(i);
      if (!xTicks.length || px - xTicks[xTicks.length - 1].x >= minGap) {
        xTicks.push({ i, x: px, label: fmtDate(pts[i].date, false) });
      }
    }

    const idealPath = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.ideal).toFixed(1)}`).join('');
    let actualPath = '';
    let last: { x: number; y: number; v: number } | null = null;
    for (let i = 0; i < pts.length; i++) {
      const r = pts[i].remaining;
      if (r === null) continue;
      actualPath += `${actualPath ? 'L' : 'M'}${x(i).toFixed(1)},${y(r).toFixed(1)}`;
      last = { x: x(i), y: y(r), v: r };
    }
    const todayIdx = this.today() ? pts.findIndex((p) => p.date === this.today()) : -1;
    return {
      w, h, left, right, top, bottom, yTicks, xTicks, idealPath, actualPath, last,
      todayX: todayIdx >= 0 ? x(todayIdx) : null, x, y,
    };
  });

  onMove(e: PointerEvent): void {
    const g = this.geom();
    if (!g) return;
    const pts = this.points();
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - g.left) / (g.w - g.left - g.right)) * (pts.length - 1))));
    const p = pts[i];
    const x = g.x(i);
    this.hover.set({
      x, ry: p.remaining === null ? null : g.y(p.remaining), iy: g.y(p.ideal),
      tipX: x > g.w / 2 ? x - 160 : x + 12,
      date: fmtDate(p.date), remaining: p.remaining, ideal: p.ideal,
    });
  }
}

function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}
