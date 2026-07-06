import { inject } from '@angular/core';
import { CanActivateFn, Router, ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { map } from 'rxjs/operators';
import { AuthService } from '../auth.service';
import { AccessState, User } from '../../store/user/user.model';
import { hasAdminOverride } from './admin-override';

/**
 * Combined guard that checks authentication, admin overrides, and full
 * consent completion in a single pass. This avoids resolving the user
 * multiple times when stacking separate guards.
 *
 * Use this on any route that requires the user to be fully through the
 * onboarding pipeline (logged in + waitlist cleared + consented).
 *
 * Checks performed in order:
 * 1. Not logged in → redirect to `/landing`
 * 2. Admin with route in `adminOverridePaths` → allow immediately
 * 3. `accessState` is `SUBMIT_INTEREST` or `WAITING` → redirect to `/early-access`
 * 4. `accessState` is not `DONE` or `consented` is false → redirect to `/consent`
 * 5. Otherwise → allow
 */
export function handleAccess(
  user: User | null | undefined,
  router: Router,
  route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): boolean {
  // Step 1: Not logged in → landing
  if (!user) {
    router.navigate(['/landing'], { queryParams: route.queryParams });
    return false;
  }

  // Step 2: Admin override → bypass all downstream checks
  if (hasAdminOverride(user, state.url)) {
    return true;
  }

  // Step 3: Still on the waitlist → early-access
  const waitingStates = [AccessState.SUBMIT_INTEREST, AccessState.WAITING];
  if (waitingStates.includes(user.accessState)) {
    router.navigate(['/early-access'], { queryParams: route.queryParams });
    return false;
  }

  // Step 4: Not fully consented → consent
  if (user.accessState !== AccessState.DONE || !user.consented) {
    router.navigate(['/consent'], { queryParams: route.queryParams });
    return false;
  }

  // Step 5: Fully through the pipeline → allow
  return true;
}

/**
 * Route guard that delegates to `handleAccess`.
 */
export const requireAuthAndConsent: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.resolveUser().pipe(
    map((user) => {
      return handleAccess(user, router, route, state);
    }),
  );
};
