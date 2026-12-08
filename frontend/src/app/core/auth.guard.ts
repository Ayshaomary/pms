import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';

import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.init();
  return user ? true : router.createUrlTree(['/login'], { queryParams: { next: state.url } });
};

export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.init();
  return user ? router.createUrlTree(['/projects']) : true;
};

/** DRF session auth answers 403 "credentials were not provided" when the session is gone. */
export const sessionInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  return next(req).pipe(
    catchError((err: HttpErrorResponse) => {
      const detail = (err.error as { detail?: string } | null)?.detail ?? '';
      const lostSession = (err.status === 401 || err.status === 403) && /credentials were not provided/i.test(detail);
      if (lostSession && !req.url.startsWith('/api/auth/') && auth.isLoggedIn()) {
        auth.sessionExpired();
      }
      return throwError(() => err);
    }),
  );
};
