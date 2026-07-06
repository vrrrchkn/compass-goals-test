import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { Router } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { Provider } from '@angular/core';
import { DevStatusBarComponent, LOCATION } from './dev-status-bar.component';
import { AuthStore } from '../../core/store/auth/auth.store';
import { AuthLoggedInMockDB } from '../../core/store/auth/auth.mock';
import { USER_DB } from '../../core/store/user/user.mock';
import { environment } from '../../../environments/environment';

/** Sets up the testing environment for DevStatusBarComponent. */
async function setup(providers: Provider[] = []) {
  const user = userEvent.setup();

  const view = await render(DevStatusBarComponent, {
    imports: [RouterTestingModule.withRoutes([{ path: 'test-url', component: DevStatusBarComponent }])],
    providers: [
      { provide: AuthStore, useClass: AuthLoggedInMockDB },
      ...providers,
    ],
  });

  return {
    user,
    fixture: view.fixture,
    router: view.fixture.debugElement.injector.get(Router),
  };
}

describe('DevStatusBarComponent', () => {
  let originalMockDb: boolean | undefined;

  beforeEach(() => {
    localStorage.clear();
    originalMockDb = environment['mockDB'];

    // Reset user admin override paths
    USER_DB[0].isAdmin = true;
    USER_DB[0].adminOverridePaths = [];
  });

  afterEach(() => {
    environment['mockDB'] = originalMockDb;
  });

  it('should render nothing when there is no mock DB data and no admin override', async () => {
    environment['mockDB'] = true;
    const { fixture } = await setup();

    const statusBar = fixture.nativeElement.querySelector('.dev-status-bar');
    expect(statusBar).toBeNull();
  });

  it('should render Mock DB warning and handle clearMockData', async () => {
    environment['mockDB'] = true;
    localStorage.setItem('mockUser', '{"uid":"1"}');
    localStorage.setItem('mockDB_users', '[]');

    const mockLocation = { reload: jest.fn() };
    const { user } = await setup([{ provide: LOCATION, useValue: mockLocation }]);

    expect(screen.getByText(/Mock DB Cached/i)).toBeVisible();

    const clearBtn = screen.getByRole('button', { name: /Clear/i });
    await user.click(clearBtn);

    // Should clear local storage keys
    expect(localStorage.getItem('mockUser')).toBeNull();
    expect(localStorage.getItem('mockDB_users')).toBeNull();

    // Should reload window
    expect(mockLocation.reload).toHaveBeenCalled();
  });

  it('should not render Mock DB warning if environment.mockDB is false', async () => {
    environment['mockDB'] = false;
    localStorage.setItem('mockUser', '{"uid":"1"}');

    const { fixture } = await setup();
    const statusBar = fixture.nativeElement.querySelector('.dev-status-bar');
    expect(statusBar).toBeNull();
  });

  it('should render Auth Bypassed link when route is in admin override paths', async () => {
    // Set current route to /test-url
    USER_DB[0].adminOverridePaths = ['/test-url'];

    const { router, fixture } = await setup();
    await router.navigate(['/test-url']);
    fixture.detectChanges();

    expect(screen.getByText(/Auth Bypassed/i)).toBeVisible();
    const manageLink = screen.getByRole('link', { name: /Manage/i });
    expect(manageLink).toBeVisible();
    expect(manageLink).toHaveAttribute('href', '/admin?tab=settings');
  });
});
