import { Component, ChangeDetectionStrategy, inject } from '@angular/core';
import { AuthStore } from '../../../core/store/auth/auth.store';
import { UserStore } from '../../../core/store/user/user.store';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatIcon } from '@angular/material/icon';

/**
 * Admin settings panel for managing route override permissions.
 * Allows the current admin to toggle which routes bypass auth guards,
 * enabling them to view pages as if they were at a different access state.
 */
@Component({
  selector: 'app-admin-settings',
  templateUrl: './admin-settings.component.html',
  styleUrl: './admin-settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIcon],
})
export class AdminSettingsComponent {
  readonly authStore = inject(AuthStore);
  private readonly userStore = inject(UserStore);

  // --------------- LOCAL UI STATE ----------------------

  /**
   * Routes available for admin override. These are the guarded routes
   * that an admin might want to view regardless of their access state.
   */
  readonly availableOverrideRoutes = [
    { path: '/early-access', label: 'Waitlist / Early Access' },
    { path: '/consent', label: 'Consent Form' },
    { path: '/onboarding', label: 'Onboarding' },
    { path: '/home', label: 'Home' },
  ];

  // --------------- ROUTE OVERRIDE MANAGEMENT -----------

  /** Returns whether the given route path is in the current admin's override list. */
  isRouteOverridden(path: string): boolean {
    const user = this.authStore.user();
    return user?.adminOverridePaths?.includes(path) ?? false;
  }

  /**
   * Toggles a route path in the current admin's `adminOverridePaths`.
   * Adds it if not present, removes it if already present.
   * Updates both the AuthStore and Firestore.
   */
  async toggleOverridePath(path: string) {
    const user = this.authStore.user();
    if (!user) return;

    const current = user.adminOverridePaths ?? [];
    const updated = current.includes(path) ?
      current.filter((p) => p !== path) :
      [...current, path];

    try {
      await this.userStore.update(user.__id, { adminOverridePaths: updated });
      const action = updated.includes(path) ? 'Enabled' : 'Disabled';
      this.snackBar.open(`${action} override for ${path}`, '', { duration: 3000 });
    } catch (e) {
      console.error(e);
      this.snackBar.open('Failed to update route override', '', { duration: 3000 });
    }
  }

  // --------------- OTHER -------------------------------

  constructor(
    private snackBar: MatSnackBar,
  ) {
  }
}
