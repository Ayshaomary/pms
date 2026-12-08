import { Component, ElementRef, HostListener, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { UiService } from '../core/ui.service';
import { Icon } from './icon';

@Component({
  selector: 'app-ui-host',
  imports: [FormsModule, Icon],
  template: `
    <div class="toasts" aria-live="polite" aria-atomic="false">
      @for (t of ui.toasts(); track t.id) {
        <div class="toast" [class]="'toast ' + t.kind" role="status">
          <app-icon [name]="t.kind === 'error' ? 'alert' : t.kind === 'info' ? 'info' : 'check'" [size]="16" />
          <span class="text">{{ t.text }}</span>
          @if (t.action; as a) {
            <button class="btn ghost sm action" (click)="a.run(); ui.dismiss(t.id)">{{ a.label }}</button>
          }
          <button class="btn ghost sm close" aria-label="Dismiss" (click)="ui.dismiss(t.id)"><app-icon name="x" [size]="14" /></button>
        </div>
      }
    </div>

    @if (ui.confirmState(); as c) {
      <div class="overlay" (mousedown)="$event.target === $event.currentTarget && ui.settleConfirm(false)">
        <div class="dialog confirm" role="alertdialog" aria-modal="true" [attr.aria-label]="c.title">
          <div class="row head">
            <span class="icon-wrap" [class.danger]="c.danger"><app-icon [name]="c.danger ? 'alert' : 'info'" [size]="18" /></span>
            <h2>{{ c.title }}</h2>
          </div>
          @if (c.message) { <p class="muted msg">{{ c.message }}</p> }
          @if (c.typeToConfirm) {
            <label class="field">
              <span>Type <b>{{ c.typeToConfirm }}</b> to confirm</span>
              <input #typeInput [(ngModel)]="typed" (keydown.enter)="canConfirm(c.typeToConfirm) && ui.settleConfirm(true)" />
            </label>
          }
          <div class="form-actions">
            <button class="btn" (click)="ui.settleConfirm(false)">Cancel</button>
            <button #okBtn class="btn" [class.primary]="!c.danger" [class.danger-solid]="c.danger"
                    [disabled]="!canConfirm(c.typeToConfirm)" (click)="ui.settleConfirm(true)">
              {{ c.confirmLabel ?? 'Confirm' }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    .toasts { position: fixed; right: 16px; bottom: 16px; z-index: 100; display: flex; flex-direction: column; gap: 8px; max-width: min(420px, calc(100vw - 32px)); }
    .toast {
      display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 16px; border-radius: 16px;
      background: var(--text); color: var(--surface); box-shadow: 0 14px 34px -10px rgb(3 28 42 / 0.5);
      animation: toast-in 0.18s ease-out;
    }
    .toast.success app-icon { color: var(--good); }
    .toast.error app-icon { color: #ff8a8a; }
    .toast .text { flex: 1; min-width: 0; }
    .toast .btn { color: inherit; height: 26px; }
    .toast .btn:hover { background: rgb(255 255 255 / 0.12); }
    .toast .action { font-weight: 700; text-decoration: underline; }
    @keyframes toast-in { from { transform: translateY(8px); opacity: 0; } to { transform: none; opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .toast { animation: none; } }
    .confirm { max-width: 440px; }
    .head { gap: 10px; margin-bottom: 8px; }
    .icon-wrap { display: inline-flex; padding: 7px; border-radius: 50%; background: var(--accent-soft); color: var(--accent-ink); }
    .icon-wrap.danger { background: color-mix(in srgb, var(--critical) 14%, transparent); color: var(--critical-ink); }
    .msg { margin: 0 0 12px; white-space: pre-line; }
  `,
})
export class UiHost {
  ui = inject(UiService);
  typed = '';
  private okBtn = viewChild<ElementRef<HTMLButtonElement>>('okBtn');
  private typeInput = viewChild<ElementRef<HTMLInputElement>>('typeInput');
  private lastOpen = signal(false);

  constructor() {
    effect(() => {
      const open = !!this.ui.confirmState();
      if (open && !this.lastOpen()) {
        this.typed = '';
        // Focus the safest useful control once the dialog renders.
        setTimeout(() => (this.typeInput() ?? this.okBtn())?.nativeElement.focus());
      }
      this.lastOpen.set(open);
    });
  }

  canConfirm(required?: string): boolean {
    return !required || this.typed.trim() === required;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    // Settle on the next tick so an open modal underneath still sees the dialog and ignores this Esc.
    if (this.ui.confirmState()) setTimeout(() => this.ui.settleConfirm(false));
  }
}
