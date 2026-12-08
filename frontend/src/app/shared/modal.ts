import { Component, HostListener, inject, input, output } from '@angular/core';

import { UiService } from '../core/ui.service';
import { Icon } from './icon';

@Component({
  selector: 'app-modal',
  imports: [Icon],
  template: `
    <div class="overlay" [class.drawer]="drawer()" (mousedown)="onBackdrop($event)">
      <div class="dialog" role="dialog" aria-modal="true" [attr.aria-label]="title()" [style.max-width]="width()">
        <div class="dialog-head">
          <h2>{{ title() }}</h2>
          <span class="spacer"></span>
          <button class="btn ghost sm" type="button" aria-label="Close" (click)="closed.emit()"><app-icon name="x" /></button>
        </div>
        <ng-content />
      </div>
    </div>
  `,
})
export class Modal {
  private ui = inject(UiService);
  title = input('');
  drawer = input(false);
  width = input<string | null>(null);
  closed = output<void>();

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.ui.confirmState()) return; // the confirm dialog on top handles Esc
    this.closed.emit();
  }

  onBackdrop(e: MouseEvent): void {
    if (e.target === e.currentTarget) this.closed.emit();
  }
}
