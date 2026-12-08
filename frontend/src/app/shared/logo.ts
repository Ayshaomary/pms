import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { MARK_AZURE, MARK_NAVY, TEXT_BOX, WORD_D } from './brand-mark';

/**
 * The ByteSphere Technologies logo, from the official outlined artwork (shared/brand-mark.ts, copied
 * from the ByteSphere UI standard). Outlined paths, so it needs no font and looks the same everywhere.
 *
 * - variant "horizontal": mark + "ByteSphere" wordmark (top bar, sign-in, printed reports)
 * - variant "mark": the mark alone (small places, under 24px)
 * - tone "auto": navy + azure, lighter in dark mode (--brand-mark-a/b in styles.css); wordmark in the text colour
 * - tone "white": for dark or brand-coloured backgrounds
 *
 * Brand rules: never stretch, recolour, add effects to, or retype the logo.
 */
@Component({
  selector: 'app-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg [attr.viewBox]="box().vb" [attr.height]="height()" [attr.width]="box().w" role="img" [attr.aria-label]="label()">
      <g [attr.transform]="markTransform">
        <path [attr.d]="navy" [attr.fill]="colors().a" />
        <path [attr.d]="azure" [attr.fill]="colors().b" [attr.opacity]="colors().op" />
      </g>
      @if (variant() === 'horizontal') {
        <g [attr.transform]="textTransform" [attr.fill]="colors().text"><path [attr.d]="word" /></g>
      }
    </svg>
  `,
  styles: `:host { display: inline-flex; flex: none; line-height: 0; } svg { display: block; }`,
})
export class Logo {
  variant = input<'horizontal' | 'mark'>('horizontal');
  tone = input<'auto' | 'white'>('auto');
  /** Rendered height of the whole logo in px. Minimum 24 (mark) and 96px wide (horizontal). */
  height = input(28);
  label = input('ByteSphere Technologies');

  readonly navy = MARK_NAVY;
  readonly azure = MARK_AZURE;
  readonly word = WORD_D;

  private static readonly M = 250.1;   // square box around the mark
  private static readonly GAP = 32.5;  // mark to wordmark, as in the original lockup

  /** Mark artwork scaled into its box. */
  readonly markTransform = `scale(${Logo.M / 202.15}) translate(-2611.3 -883.64)`;
  /** Wordmark (without the small "TECHNOLOGIES" tagline) vertically centred on the mark. */
  readonly textTransform =
    `translate(${Logo.M + Logo.GAP - TEXT_BOX.x} ${(Logo.M - TEXT_BOX.wordH) / 2 - TEXT_BOX.y})`;

  colors = computed(() =>
    this.tone() === 'white'
      ? { a: '#fff', b: '#fff', op: 0.6, text: '#fff' }
      : { a: 'var(--brand-mark-a)', b: 'var(--brand-mark-b)', op: 1, text: 'currentColor' },
  );

  box = computed(() => {
    const w = this.variant() === 'mark' ? Logo.M : Logo.M + Logo.GAP + TEXT_BOX.w;
    return { vb: `0 0 ${w} ${Logo.M}`, w: Math.round((this.height() * w) / Logo.M) };
  });
}
