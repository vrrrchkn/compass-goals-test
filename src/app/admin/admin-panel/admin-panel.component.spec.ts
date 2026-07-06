import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { Router, ActivatedRoute } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Provider } from '@angular/core';

import { AdminPanelComponent } from './admin-panel.component';
import { DATABASE_SERVICE } from 'src/app/core/firebase/database.service';
import { FirebaseMockService } from 'src/app/core/firebase/firebase.mock.service';
import { BATCH_WRITE_SERVICE } from 'src/app/core/store/batch-write.service';
import { BatchWriteMockService } from 'src/app/core/store/batch-write.mock.service';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { AuthLoggedInMockDB } from 'src/app/core/store/auth/auth.mock';
import { UserStore } from 'src/app/core/store/user/user.store';
import { UserContextStore } from 'src/app/core/store/user-context/user-context.store';

/** Sets up the testing environment for AdminPanelComponent using render. */
async function setup(providers: Provider[] = [], componentInputs: any = {}) {
  const user = userEvent.setup();
  const routerMock = {
    navigate: jest.fn(),
    url: '/admin',
    events: { pipe: () => ({ subscribe: () => {} }) },
  };
  const activatedRouteMock = {
    snapshot: {
      paramMap: { get: () => null },
      queryParamMap: { get: () => null },
    },
  };
  const snackBarMock = {
    open: jest.fn(),
  };

  const view = await render(AdminPanelComponent, {
    providers: [
      { provide: Router, useValue: routerMock },
      { provide: ActivatedRoute, useValue: activatedRouteMock },
      { provide: MatSnackBar, useValue: snackBarMock },
      { provide: DATABASE_SERVICE, useClass: FirebaseMockService },
      { provide: BATCH_WRITE_SERVICE, useClass: BatchWriteMockService },
      { provide: AuthStore, useClass: AuthLoggedInMockDB },
      UserStore,
      UserContextStore,
      ...providers,
    ],
    componentInputs,
  });

  return {
    user,
    fixture: view.fixture,
    routerMock,
    snackBarMock,
    view,
  };
}

describe('AdminPanelComponent', () => {
  it('should default to users tab and render user list when no tab input is provided', async () => {
    await setup();

    // Check that the users tab is marked active
    const usersTab = screen.getByRole('button', { name: /users/i });
    expect(usersTab).toHaveClass('active');

    // AdminUserListComponent is rendered
    expect(screen.getByRole('heading', { name: /Waitlist/i })).toBeVisible();
    expect(screen.queryByRole('heading', { name: /Route Override/i })).not.toBeInTheDocument();
  });

  it('should display settings tab when settings input is provided', async () => {
    await setup([], { tab: 'settings' });

    // Check that the settings tab is marked active
    const settingsTab = screen.getByRole('button', { name: /settings/i });
    expect(settingsTab).toHaveClass('active');

    // AdminSettingsComponent is rendered
    expect(screen.getByRole('heading', { name: /Route Override/i })).toBeVisible();
    expect(screen.queryByRole('heading', { name: /Waitlist/i })).not.toBeInTheDocument();
  });

  it('should switch tabs and update query params on tab click', async () => {
    const { user, routerMock } = await setup();

    const settingsTab = screen.getByRole('button', { name: /settings/i });
    await user.click(settingsTab);

    // Verify local tab state updates to settings
    expect(settingsTab).toHaveClass('active');
    expect(screen.getByRole('heading', { name: /Route Override/i })).toBeVisible();

    // Verify query param navigation triggered
    expect(routerMock.navigate).toHaveBeenCalledWith([], {
      relativeTo: expect.any(Object),
      queryParams: { tab: 'settings' },
      queryParamsHandling: 'merge',
    });
  });
});
