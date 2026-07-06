import { inject } from '@angular/core';
import { CanActivateFn, Router, ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { User } from '../../store/user/user.model';
import { map } from 'rxjs/operators';
import { AuthService } from '../auth.service';

/**
 * Ensures the user is logged in. If not, redirects to `/landing`.
 */
export function handleAccess(
  user: User | null | undefined,
  router: Router,
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): boolean {
  if (!user) {
    router.navigate(['/landing'], { queryParams: route.queryParams });
    return false;
  }
  return true;
}

/**
 * Route guard that delegates to `handleAccess`.
 */
export const requireAuth: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.resolveUser().pipe(
    map((user) => {
      return handleAccess(user, router, route, state);
    }),
  );
};
