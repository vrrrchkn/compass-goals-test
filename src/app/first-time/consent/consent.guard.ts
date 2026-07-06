import { inject } from '@angular/core';
import { CanActivateFn, Router, ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { map } from 'rxjs/operators';
import { AuthService } from '../../core/auth/auth.service';
import { User, AccessState } from '../../core/store/user/user.model';
import { hasAdminOverride } from '../../core/auth/guards/admin-override';

/**
 * Single guard logic for the consent page that checks two conditions:
 *
 * 1. User has cleared the waitlist (accessState is CONSENT or DONE,
 *    i.e. not SUBMIT_INTEREST or WAITING). If still on the waitlist,
 *    redirects to `/early-access`.
 *
 * 2. User still needs to consent (accessState is not DONE, or consented
 *    is false). If already fully consented, redirects to `/home`.
 */
export function handleAccess(
  user: User | null | undefined,
  router: Router,
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): boolean {
  if (hasAdminOverride(user, state.url)) return true;

  // Check 1: Has the user cleared the waitlist?
  const waitingStates = [AccessState.SUBMIT_INTEREST, AccessState.WAITING];
  if (user && waitingStates.includes(user.accessState)) {
    router.navigate(['/early-access'], { queryParams: route.queryParams });
    return false;
  }

  // Check 2: Does the user still need to consent?
  if (user && user.accessState === AccessState.DONE && user.consented) {
    router.navigate(['/home'], { queryParams: route.queryParams });
    return false;
  }

  return true;
}

/**
 * Route guard that delegates to `handleAccess`.
 */
export const consentGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.resolveUser().pipe(
    map((user) => {
      return handleAccess(user, router, route, state);
    }),
  );
};
