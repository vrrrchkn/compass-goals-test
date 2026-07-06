import { inject } from '@angular/core';
import { CanActivateFn, Router, ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { User } from '../../store/user/user.model';
import { map } from 'rxjs/operators';
import { AuthService } from '../auth.service';

/**
 * Restricts access to admin users only. Non-admin users are redirected
 * to `/home`.
 *
 * This guard should always be placed *after* `requireAuth` in the
 * `canActivate` array, since it assumes the user is already authenticated.
 */
export function handleAccess(
  user: User | null | undefined,
  router: Router,
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): boolean {
  if (!user?.isAdmin) {
    router.navigate(['/home'], { queryParams: route.queryParams });
    return false;
  }
  return true;
}

/**
 * Route guard that delegates to `handleAccess`.
 */
export const requireAdmin: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.resolveUser().pipe(
    map((user) => {
      return handleAccess(user, router, route, state);
    }),
  );
};
