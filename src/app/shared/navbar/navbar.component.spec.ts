import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { Provider } from '@angular/core';

import { NavbarComponent } from './navbar.component';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { AuthMockDB, AuthLoggedInMockDB } from 'src/app/core/store/auth/auth.mock';
import { USER_DB } from 'src/app/core/store/user/user.mock';

/** Sets up the testing environment for NavbarComponent using render. */
async function setup(providers: Provider[] = []) {
  const user = userEvent.setup();

  const view = await render(NavbarComponent, {
    providers: [
      { provide: AuthStore, useClass: AuthMockDB },
      ...providers,
    ],
  });

  return {
    user,
    fixture: view.fixture,
    authStore: view.fixture.debugElement.injector.get(AuthStore),
  };
}

describe('NavbarComponent', () => {
  it('should not show profile picture when logged out', async () => {
    await setup();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('should show profile picture when logged in, and clicking it opens menu with logout option', async () => {
    const { user, authStore } = await setup([
      { provide: AuthStore, useClass: AuthLoggedInMockDB },
    ]);

    const profilePic = screen.getByRole('img');
    expect(profilePic).toBeVisible();
    expect(profilePic).toHaveAttribute('src', USER_DB[0].photoURL);

    // Menu should not be in the document initially
    expect(screen.queryByText(/Logout/i)).toBeNull();

    // Click profile pic to open menu
    await user.click(profilePic);

    // Logout should be visible now
    const logoutBtn = screen.getByText(/Logout/i);
    expect(logoutBtn).toBeVisible();

    const logoutSpy = jest.spyOn(authStore, 'logout');
    await user.click(logoutBtn);
    expect(logoutSpy).toHaveBeenCalled();
    logoutSpy.mockRestore();
  });
});
