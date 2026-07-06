import { inject } from '@angular/core';
import { CanActivateFn, Router, ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { map } from 'rxjs/operators';
import { AuthService } from '../../core/auth/auth.service';
import { User, AccessState } from '../../core/store/user/user.model';
import { hasAdminOverride } from '../../core/auth/guards/admin-override';

/**
 * Ensures the user is currently on the waitlist. Users who have already
 * cleared the waitlist will be redirected to the consent page.
 *
 * This function is shared between the auth guard and the component's
 * reactive effect so they stay synchronized.
 */
export function handleAccess(
  user: User | null | undefined,
  router: Router,
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): boolean {
  if (hasAdminOverride(user, state.url)) return true;

  const waitingStates = [AccessState.SUBMIT_INTEREST, AccessState.WAITING];
  if (user && !waitingStates.includes(user.accessState)) {
    router.navigate(['/consent'], { queryParams: route.queryParams });
    return false;
  }

  return true;
}

/**
 * Route guard that delegates to `handleAccess`.
 */
export const earlyAccessGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.resolveUser().pipe(
    map((user) => {
      return handleAccess(user, router, route, state);
    }),
  );
};
