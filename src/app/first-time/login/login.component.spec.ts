import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { Provider } from '@angular/core';

import { LoginComponent } from './login.component';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { AuthMockDB, AuthLoggedInMockDB } from 'src/app/core/store/auth/auth.mock';
import { USER_DB } from 'src/app/core/store/user/user.mock';

/** Sets up the testing environment for LoginComponent using render. */
async function setup(providers: Provider[] = []) {
  const user = userEvent.setup();

  const view = await render(LoginComponent, {
    imports: [],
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

describe('LoginComponent', () => {
  it('should render login state when user is logged out', async () => {
    const { user, authStore } = await setup();

    expect(screen.getByText(/Hello!/i)).toBeVisible();
    const loginBtn = screen.getByRole('button', { name: /Login/i });
    expect(loginBtn).toBeVisible();

    const loginSpy = jest.spyOn(authStore, 'login');
    await user.click(loginBtn);
    expect(loginSpy).toHaveBeenCalledWith('google.com', { doNotRoute: true });
    loginSpy.mockRestore();
  });

  it('should render logout state when user is logged in', async () => {
    const { user, authStore } = await setup([
      { provide: AuthStore, useClass: AuthLoggedInMockDB },
    ]);

    expect(screen.getByText(`Hello ${USER_DB[0].name}!`)).toBeVisible();
    const logoutBtn = screen.getByRole('button', { name: /Logout/i });
    expect(logoutBtn).toBeVisible();

    const logoutSpy = jest.spyOn(authStore, 'logout');
    await user.click(logoutBtn);
    expect(logoutSpy).toHaveBeenCalledWith({ doNotRoute: true });
    logoutSpy.mockRestore();
  });
});
