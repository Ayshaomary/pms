import { DOCUMENT } from '@angular/common';
import { Component, afterNextRender, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { UiHost } from './shared/ui-host';

const RIPPLE_TARGETS = '.btn, .pill, .segmented button';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, UiHost],
  template: '<router-outlet /><app-ui-host />',
})
export class App {
  constructor() {
    const doc = inject(DOCUMENT);
    // Water-drop ripple on every button press. One listener for the whole app;
    // the ring is styled by `.ripple` in styles.css and removes itself when done.
    afterNextRender(() => {
      const reduced = doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)');
      doc.addEventListener(
        'pointerdown',
        (e: PointerEvent) => {
          if (reduced?.matches || e.button !== 0) return;
          const el = (e.target as Element | null)?.closest<HTMLElement>(RIPPLE_TARGETS);
          if (!el || (el as HTMLButtonElement).disabled) return;
          const r = el.getBoundingClientRect();
          const size = Math.max(r.width, r.height) * 2.2;
          const ring = doc.createElement('span');
          ring.className = 'ripple';
          ring.setAttribute('aria-hidden', 'true');
          ring.style.width = ring.style.height = `${size}px`;
          ring.style.left = `${e.clientX - r.left - size / 2}px`;
          ring.style.top = `${e.clientY - r.top - size / 2}px`;
          el.appendChild(ring);
          ring.addEventListener('animationend', () => ring.remove(), { once: true });
          setTimeout(() => ring.remove(), 1000); // in case the animation never runs
        },
        { passive: true },
      );
    });
  }
}
