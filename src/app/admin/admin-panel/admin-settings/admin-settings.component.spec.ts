import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Provider } from '@angular/core';

import { AdminSettingsComponent } from './admin-settings.component';
import { DATABASE_SERVICE } from 'src/app/core/firebase/database.service';
import { FirebaseMockService } from 'src/app/core/firebase/firebase.mock.service';
import { BATCH_WRITE_SERVICE } from 'src/app/core/store/batch-write.service';
import { BatchWriteMockService } from 'src/app/core/store/batch-write.mock.service';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { AuthLoggedInMockDB } from 'src/app/core/store/auth/auth.mock';
import { UserStore } from 'src/app/core/store/user/user.store';
import { USER_DB } from 'src/app/core/store/user/user.mock';

/** Sets up the testing environment for AdminSettingsComponent using render. */
async function setup(providers: Provider[] = []) {
  const user = userEvent.setup();
  const snackBarMock = {
    open: jest.fn(),
  };

  const view = await render(AdminSettingsComponent, {
    providers: [
      { provide: MatSnackBar, useValue: snackBarMock },
      { provide: DATABASE_SERVICE, useClass: FirebaseMockService },
      { provide: BATCH_WRITE_SERVICE, useClass: BatchWriteMockService },
      { provide: AuthStore, useClass: AuthLoggedInMockDB },
      UserStore,
      ...providers,
    ],
  });

  return {
    user,
    fixture: view.fixture,
    snackBarMock,
    userStore: view.fixture.debugElement.injector.get(UserStore),
  };
}

describe('AdminSettingsComponent', () => {
  beforeEach(() => {
    // Reset the static mock user overrides
    USER_DB[0].adminOverridePaths = [];
  });

  it('should render all override routes as inactive by default', async () => {
    await setup();

    expect(screen.getByRole('heading', { name: /Route Override/i })).toBeVisible();

    // Verify all toggles show off
    const toggles = screen.getAllByText('toggle_off');
    expect(toggles.length).toBe(4);
  });

  it('should display active toggle when route path is already overridden', async () => {
    USER_DB[0].adminOverridePaths = ['/consent', '/onboarding'];
    await setup();

    // Verify 2 toggle on and 2 toggle off
    expect(screen.getAllByText('toggle_on').length).toBe(2);
    expect(screen.getAllByText('toggle_off').length).toBe(2);
  });

  it('should call userStore update, mutate override paths, and show success snackbar on toggle', async () => {
    const { user, userStore, snackBarMock } = await setup();

    // Spy on the store update method
    const updateSpy = jest.spyOn(userStore, 'update').mockResolvedValue(undefined as any);

    // Toggle `/consent` path (second item in list)
    const consentLabel = screen.getByText('/consent');
    const container = consentLabel.closest('.override-route-item');
    const toggle = container!.querySelector('.override-toggle');

    await user.click(toggle!);

    // Verify userStore.update called with updated list
    expect(updateSpy).toHaveBeenCalledWith('1', {
      adminOverridePaths: ['/consent'],
    });

    // Verify snackbar opened
    expect(snackBarMock.open).toHaveBeenCalledWith('Enabled override for /consent', '', { duration: 3000 });

    updateSpy.mockRestore();
  });
});
