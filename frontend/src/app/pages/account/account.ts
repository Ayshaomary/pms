import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { AuthService } from '../../core/auth.service';
import { errorMessage } from '../../core/labels';

@Component({
  selector: 'app-account',
  imports: [FormsModule],
  template: `
    <div class="page" style="max-width: 720px">
      <div class="page-head"><h1>Your account</h1></div>
      <div class="stack">
        <form class="card" (ngSubmit)="saveProfile()">
          <h2>Profile</h2>
          @if (profileMsg()) { <div class="alert" [class.error]="profileErr()" [class.info]="!profileErr()">{{ profileMsg() }}</div> }
          <div class="form-grid two">
            <label class="field"><span>First name</span><input name="first" autocomplete="given-name" [(ngModel)]="profile.first_name" /></label>
            <label class="field"><span>Last name</span><input name="last" autocomplete="family-name" [(ngModel)]="profile.last_name" /></label>
            <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" [(ngModel)]="profile.email" /></label>
            <label class="field">
              <span>Username</span>
              <input [value]="auth.user()?.username ?? ''" disabled />
              <small class="faint">Used to sign in and for @mentions. It can't be changed.</small>
            </label>
          </div>
          <div class="form-actions"><button class="btn primary">Save profile</button></div>
        </form>

        <form class="card" (ngSubmit)="changePassword()">
          <h2>Change password</h2>
          @if (pwMsg()) { <div class="alert" [class.error]="pwErr()" [class.info]="!pwErr()">{{ pwMsg() }}</div> }
          <div class="form-grid two">
            <label class="field"><span>Current password</span><input name="cur" type="password" autocomplete="current-password" [(ngModel)]="pw.current" /></label>
            <label class="field"><span>New password</span><input name="new" type="password" autocomplete="new-password" [(ngModel)]="pw.next" /></label>
          </div>
          <div class="form-actions"><button class="btn primary" [disabled]="!pw.current || !pw.next">Change password</button></div>
        </form>
      </div>
    </div>
  `,
  styles: `
    .form-grid.two { grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); }
  `,
})
export class AccountPage {
  auth = inject(AuthService);
  profile = {
    email: this.auth.user()?.email ?? '',
    first_name: this.auth.user()?.first_name ?? '',
    last_name: this.auth.user()?.last_name ?? '',
  };
  pw = { current: '', next: '' };
  profileMsg = signal<string | null>(null);
  profileErr = signal(false);
  pwMsg = signal<string | null>(null);
  pwErr = signal(false);

  saveProfile(): void {
    this.auth.updateProfile(this.profile).subscribe({
      next: () => { this.profileErr.set(false); this.profileMsg.set('Profile saved.'); },
      error: (e) => { this.profileErr.set(true); this.profileMsg.set(errorMessage(e)); },
    });
  }

  changePassword(): void {
    this.auth.changePassword(this.pw.current, this.pw.next).subscribe({
      next: () => { this.pwErr.set(false); this.pwMsg.set('Password changed.'); this.pw = { current: '', next: '' }; },
      error: (e) => { this.pwErr.set(true); this.pwMsg.set(errorMessage(e)); },
    });
  }
}
