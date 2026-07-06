import { inject } from '@angular/core';
import { CanActivateFn, Router, ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { map } from 'rxjs/operators';
import { AuthService } from '../auth.service';
import { hasAdminOverride } from './admin-override';
import { User } from '../../store/user/user.model';

/**
 * Redirects already-authenticated users away from public pages (landing,
 * login) to `/home`. Returns `true` only for unauthenticated users,
 * allowing them to view the public page.
 */
export function handleAccess(
  user: User | null | undefined,
  router: Router,
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): boolean {
  if (user) {
    // Admin override short-circuit
    if (hasAdminOverride(user, state.url)) return true;

    // Already logged in → send to home
    router.navigate(['/home'], { queryParams: route.queryParams });
    return false;
  }
  return true;
}

/**
 * Route guard that delegates to `handleAccess`.
 */
export const redirectIfAuthenticated: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.resolveUser().pipe(
    map((user) => {
      return handleAccess(user, router, route, state);
    }),
  );
};
