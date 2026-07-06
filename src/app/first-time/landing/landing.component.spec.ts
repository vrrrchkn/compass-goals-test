import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { Provider } from '@angular/core';

import { LandingComponent } from './landing.component';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { AuthMockDB } from 'src/app/core/store/auth/auth.mock';

/** Sets up the testing environment for LandingComponent using render. */
async function setup(providers: Provider[] = []) {
  const user = userEvent.setup();

  const view = await render(LandingComponent, {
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

describe('LandingComponent', () => {
  it('should render the landing title and call authStore login when CTA is clicked', async () => {
    const { user, authStore } = await setup();

    // Verify title is rendered
    expect(screen.getByRole('heading', { name: /Your Value Proposition Here/i })).toBeVisible();

    // Spy on the authStore login method
    const loginSpy = jest.spyOn(authStore, 'login');

    // Click the Sign Up CTA button
    const ctaBtn = screen.getByRole('button', { name: /Sign Up to Join/i });
    await user.click(ctaBtn);

    expect(loginSpy).toHaveBeenCalledWith('google.com');

    loginSpy.mockRestore();
  });
});
