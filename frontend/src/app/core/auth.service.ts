import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, firstValueFrom, map, of, tap } from 'rxjs';

import { User } from './models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);

  readonly user = signal<User | null>(null);
  readonly isLoggedIn = computed(() => this.user() !== null);
  private loaded = false;

  /** Ensures the CSRF cookie exists and loads the current session's user once. */
  init(): Promise<User | null> {
    if (this.loaded) return Promise.resolve(this.user());
    return firstValueFrom(
      this.http.get<{ user: User | null }>('/api/auth/csrf/').pipe(
        map((r) => r.user ?? null),
        catchError(() => of(null)),
        tap((u) => {
          this.user.set(u);
          this.loaded = true;
        }),
      ),
    );
  }

  login(username: string, password: string): Observable<User> {
    return this.http
      .post<User>('/api/auth/login/', { username, password })
      .pipe(tap((u) => this.user.set(u)));
  }

  register(data: { username: string; email: string; first_name: string; last_name: string; password: string }) {
    return this.http.post<User>('/api/auth/register/', data).pipe(tap((u) => this.user.set(u)));
  }

  updateProfile(data: Partial<User>) {
    return this.http.patch<User>('/api/auth/me/', data).pipe(tap((u) => this.user.set(u)));
  }

  changePassword(current_password: string, new_password: string) {
    return this.http.post<void>('/api/auth/password/', { current_password, new_password });
  }

  logout(): void {
    this.http
      .post('/api/auth/logout/', {})
      .pipe(
        catchError(() => of(null)),
        map(() => null),
      )
      .subscribe(() => this.sessionExpired());
  }

  /** Called when the backend says we are no longer authenticated. */
  sessionExpired(): void {
    this.user.set(null);
    this.router.navigate(['/login']);
  }
}
