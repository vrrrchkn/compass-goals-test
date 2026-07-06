import { Component, inject, computed, InjectionToken } from '@angular/core';
import { Router, NavigationEnd, RouterLink } from '@angular/router';

export const LOCATION = new InjectionToken<Location>('Window Location', {
  providedIn: 'root',
  factory: () => window.location,
});
import { MatIcon } from '@angular/material/icon';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs/operators';
import { interval } from 'rxjs';
import { AuthStore } from '../../core/store/auth/auth.store';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-dev-status-bar',
  standalone: true,
  imports: [MatIcon, RouterLink],
  templateUrl: './dev-status-bar.component.html',
  styleUrl: './dev-status-bar.component.scss',
})
export class DevStatusBarComponent {
  private readonly authStore = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly location = inject(LOCATION);

  // --------------- INPUTS AND OUTPUTS ------------------

  /** Current route URL, updated on every navigation. */
  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  // --------------- COMPUTED DATA -----------------------

  /** Whether the admin override is active for the current route. */
  readonly showAdminOverride = computed(() => {
    const user = this.authStore.user();
    const url = this.currentUrl();
    if (!user?.isAdmin || !user.adminOverridePaths?.length) {
      return false;
    }
    return user.adminOverridePaths.includes(url);
  });

  private checkHasMockData(): boolean {
    if (!environment['mockDB']) return false;
    return Object.keys(localStorage).some(
      (key) => key.startsWith('mockDB_') || key === 'mockUser',
    );
  }

  /** Whether there is local storage data for Mock DB, polled every second. */
  readonly showMockDbWarning = toSignal(
    interval(1000).pipe(map(() => this.checkHasMockData())),
    { initialValue: this.checkHasMockData() },
  );

  // --------------- EVENT HANDLING ----------------------

  /**
   * Clears all mock data from localStorage and reloads the page to reset the application state.
   */
  clearMockData() {
    Object.keys(localStorage).forEach((key) => {
      if (key.startsWith('mockDB_') || key === 'mockUser') {
        localStorage.removeItem(key);
      }
    });
    this.location.reload();
  }
}
