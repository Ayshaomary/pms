import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { AuthService } from '../../core/auth.service';
import { errorMessage } from '../../core/labels';
import { Icon } from '../../shared/icon';
import { Logo } from '../../shared/logo';

@Component({
  selector: 'app-login',
  imports: [FormsModule, RouterLink, Icon, Logo],
  template: `
    <main class="auth">
      <aside class="intro" aria-hidden="true">
        <span class="bubble b1"></span><span class="bubble b2"></span><span class="bubble b3"></span><span class="bubble b4"></span>
        <div class="brand"><app-logo tone="white" [height]="32" /><span class="product">PMS</span></div>
        <h2>Run your project from one shared tracker.</h2>
        <ul>
          <li><app-icon name="dashboard" [size]="18" /><span><b>Live dashboard</b>: key figures, workload by sprint, burndown and milestones, updated as the team works.</span></li>
          <li><app-icon name="board" [size]="18" /><span><b>Task board</b>: update Status and % Done in seconds, drag cards between columns.</span></li>
          <li><app-icon name="users" [size]="18" /><span><b>Built for teams</b>: roles, comments and an activity feed of every change.</span></li>
        </ul>
        <svg class="waves" viewBox="0 0 1440 220" preserveAspectRatio="none" aria-hidden="true">
          <path class="w1" d="M0 120c120-40 240-40 360 0s240 40 360 0 240-40 360 0 240 40 360 0v100H0z" />
          <path class="w2" d="M0 150c120-30 240-30 360 0s240 30 360 0 240-30 360 0 240 30 360 0v70H0z" />
          <path class="w3" d="M0 180c120-20 240-20 360 0s240 20 360 0 240-20 360 0 240 20 360 0v40H0z" />
        </svg>
      </aside>

      <section class="panel">
        <div class="card auth-card">
          <div class="brand mobile-brand"><app-logo [height]="28" /><span class="product">PMS</span></div>
          <h1>{{ isRegister() ? 'Create your account' : 'Welcome back' }}</h1>
          <p class="muted lead">
            {{ isRegister() ? 'Join your team. A project manager can then invite you to projects.' : 'Sign in to continue to your projects.' }}
          </p>

          @if (error()) { <div class="alert error" role="alert">{{ error() }}</div> }

          <form (ngSubmit)="submit()" class="stack">
            @if (isRegister()) {
              <div class="form-grid">
                <label class="field"><span>First name</span><input name="first_name" [(ngModel)]="form.first_name" autocomplete="given-name" /></label>
                <label class="field"><span>Last name</span><input name="last_name" [(ngModel)]="form.last_name" autocomplete="family-name" /></label>
              </div>
              <label class="field"><span>Email</span><input name="email" type="email" required [(ngModel)]="form.email" autocomplete="email" /></label>
            }
            <label class="field">
              <span>{{ isRegister() ? 'Username' : 'Username or email' }}</span>
              <input name="username" required [(ngModel)]="form.username" autocomplete="username" autofocus />
            </label>
            <label class="field">
              <span>Password</span>
              <div class="pw">
                <input name="password" [type]="showPassword() ? 'text' : 'password'" required [(ngModel)]="form.password"
                       [attr.autocomplete]="isRegister() ? 'new-password' : 'current-password'" />
                <button type="button" class="btn ghost sm" (click)="showPassword.set(!showPassword())"
                        [attr.aria-label]="showPassword() ? 'Hide password' : 'Show password'">{{ showPassword() ? 'Hide' : 'Show' }}</button>
              </div>
              @if (isRegister()) { <small class="faint">At least 8 characters; avoid common or all-number passwords.</small> }
            </label>
            <button class="btn primary submit" type="submit" [disabled]="busy() || !form.username || !form.password">
              {{ busy() ? 'Please wait…' : isRegister() ? 'Create account' : 'Sign in' }}
            </button>
          </form>

          <p class="muted switch">
            @if (isRegister()) {
              Already have an account? <a routerLink="/login">Sign in</a>
            } @else {
              New here? <a routerLink="/register">Create an account</a>
            }
          </p>
        </div>
      </section>
    </main>
  `,
  styles: `
    .auth { min-height: 100vh; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    /* Ocean hero: deep-water gradient, light caustics, drifting bubbles and rolling waves. */
    .intro {
      position: relative; overflow: hidden; isolation: isolate;
      background:
        radial-gradient(700px 420px at 15% 10%, rgb(120 220 255 / 0.30), transparent 60%),
        radial-gradient(600px 400px at 90% 30%, rgb(60 210 220 / 0.22), transparent 60%),
        linear-gradient(165deg, #0874b0 0%, #05588a 50%, #033a5e 100%);
      color: #fff; padding: 48px 56px 140px;
      display: flex; flex-direction: column; justify-content: center; gap: 24px;
    }
    .intro > :not(.bubble):not(.waves) { position: relative; z-index: 1; }
    .intro .brand { color: #fff; font-size: 22px; }
    .intro h2 { font-size: 32px; line-height: 1.2; max-width: 470px; font-weight: 800; letter-spacing: -0.01em; }
    .intro ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 18px; max-width: 470px; }
    .intro li {
      display: flex; gap: 12px; align-items: flex-start; color: #e3f6ff; line-height: 1.5;
      padding: 12px 14px; border-radius: 16px; background: rgb(255 255 255 / 0.08); border: 1px solid rgb(255 255 255 / 0.14);
      -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
    }
    .intro li b { color: #fff; }
    .intro app-icon { margin-top: 2px; color: #bdeeff; }
    .waves { position: absolute; left: 0; right: 0; bottom: 0; width: 200%; height: 160px; z-index: 0; animation: drift 18s linear infinite; }
    .waves .w1 { fill: rgb(255 255 255 / 0.08); }
    .waves .w2 { fill: rgb(255 255 255 / 0.10); }
    .waves .w3 { fill: rgb(255 255 255 / 0.14); }
    @keyframes drift { from { transform: translateX(0); } to { transform: translateX(-50%); } }
    .bubble {
      position: absolute; z-index: 0; border-radius: 50%; pointer-events: none;
      background: radial-gradient(circle at 32% 28%, rgb(255 255 255 / 0.75) 0 10%, rgb(255 255 255 / 0.12) 40%, rgb(255 255 255 / 0.04) 70%);
      border: 1px solid rgb(255 255 255 / 0.25);
      animation: rise 14s ease-in-out infinite;
    }
    .b1 { width: 70px; height: 70px; left: 70%; bottom: 18%; }
    .b2 { width: 26px; height: 26px; left: 82%; bottom: 40%; animation-delay: -4s; animation-duration: 11s; }
    .b3 { width: 44px; height: 44px; left: 8%; bottom: 8%; animation-delay: -7s; animation-duration: 16s; }
    .b4 { width: 16px; height: 16px; left: 58%; bottom: 62%; animation-delay: -2s; animation-duration: 9s; }
    @keyframes rise { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-26px); } }
    @media (prefers-reduced-motion: reduce) { .waves, .bubble { animation: none; } }
    .panel { display: flex; align-items: center; justify-content: center; padding: 24px 16px; }
    .auth-card { width: 100%; max-width: 420px; padding: 32px; border-radius: 26px; }
    .brand { font-weight: 800; font-size: 19px; display: flex; align-items: center; gap: 10px; }
    .mobile-brand { display: none; margin-bottom: 18px; }
    .brand .product { padding-left: 12px; border-left: 1px solid currentColor; line-height: 1.2; }
    .intro .brand .product { border-color: rgb(255 255 255 / 0.45); }
    .mobile-brand .product { border-color: var(--border-strong); }
    h1 { margin-bottom: 6px; }
    .lead { margin: 0 0 20px; }
    .pw { position: relative; }
    .pw input { padding-right: 64px; }
    .pw .btn { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); }
    .submit { height: 42px; margin-top: 4px; font-size: 15px; }
    .switch { margin: 20px 0 0; text-align: center; }
    @media (max-width: 860px) {
      .auth { grid-template-columns: 1fr; }
      .intro { display: none; }
      .mobile-brand { display: flex; }
    }
  `,
})
export class LoginPage {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  isRegister = computed(() => this.route.snapshot.data['mode'] === 'register');
  busy = signal(false);
  error = signal<string | null>(null);
  showPassword = signal(false);
  form = { username: '', email: '', first_name: '', last_name: '', password: '' };

  submit(): void {
    this.error.set(null);
    this.busy.set(true);
    const req = this.isRegister()
      ? this.auth.register(this.form)
      : this.auth.login(this.form.username, this.form.password);
    req.subscribe({
      next: () => {
        const next = this.route.snapshot.queryParamMap.get('next');
        this.router.navigateByUrl(next && next.startsWith('/') && !next.startsWith('//') ? next : '/projects');
      },
      error: (e) => {
        this.error.set(errorMessage(e));
        this.busy.set(false);
      },
    });
  }
}
