import { Injectable, signal } from '@angular/core';

export type ToastKind = 'success' | 'error' | 'info';

export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
  action?: { label: string; run: () => void };
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  danger?: boolean;
  /** Require the user to type this exact text before confirming (for destructive actions). */
  typeToConfirm?: string;
}

interface ConfirmState extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

/** App-wide feedback: toasts and a styled confirm dialog (rendered by <app-ui-host>). */
@Injectable({ providedIn: 'root' })
export class UiService {
  readonly toasts = signal<Toast[]>([]);
  readonly confirmState = signal<ConfirmState | null>(null);
  private nextId = 1;

  toast(text: string, kind: ToastKind = 'success', action?: Toast['action'], ms = 4000): void {
    const id = this.nextId++;
    this.toasts.update((list) => [...list.slice(-3), { id, kind, text, action }]);
    setTimeout(() => this.dismiss(id), action ? Math.max(ms, 6000) : ms);
  }

  success(text: string, action?: Toast['action']): void {
    this.toast(text, 'success', action);
  }

  error(text: string): void {
    this.toast(text, 'error', undefined, 7000);
  }

  dismiss(id: number): void {
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }

  confirm(options: ConfirmOptions): Promise<boolean> {
    this.confirmState()?.resolve(false);
    return new Promise((resolve) => this.confirmState.set({ ...options, resolve }));
  }

  settleConfirm(ok: boolean): void {
    const state = this.confirmState();
    if (!state) return;
    this.confirmState.set(null);
    state.resolve(ok);
  }
}
