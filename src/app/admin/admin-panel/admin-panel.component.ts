import { Component, ChangeDetectionStrategy, inject, input, linkedSignal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIcon } from '@angular/material/icon';
import { AdminUserListComponent } from './admin-user-list/admin-user-list.component';
import { AdminSettingsComponent } from './admin-settings/admin-settings.component';

/** The available tabs in the admin panel. */
type AdminTab = 'users' | 'settings';

/**
 * Parent admin panel component that provides tab-based navigation
 * between the user management list and admin settings.
 */
@Component({
  selector: 'app-admin-panel',
  templateUrl: './admin-panel.component.html',
  styleUrl: './admin-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatIcon,
    AdminUserListComponent,
    AdminSettingsComponent,
  ],
})
export class AdminPanelComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  // --------------- INPUTS AND OUTPUTS ------------------

  /** The tab query parameter. */
  tab = input<AdminTab>();

  // --------------- COMPUTED DATA -----------------------

  /** The currently active tab. */
  activeTab = linkedSignal<AdminTab>(() => {
    const tabParam = this.tab();
    return (tabParam === 'settings' || tabParam === 'users') ? tabParam : 'users';
  });

  // --------------- EVENT HANDLING ----------------------

  setTab(tab: AdminTab) {
    this.activeTab.set(tab);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }
}
