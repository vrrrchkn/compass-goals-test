import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { ActivatedRoute, Router } from '@angular/router';
import { Provider } from '@angular/core';
import { Location } from '@angular/common';
import { MatSnackBar } from '@angular/material/snack-bar';

import { ConsentComponent } from './consent.component';
import { DATABASE_SERVICE } from 'src/app/core/firebase/database.service';
import { FirebaseMockService } from 'src/app/core/firebase/firebase.mock.service';
import { BATCH_WRITE_SERVICE } from 'src/app/core/store/batch-write.service';
import { BatchWriteMockService } from 'src/app/core/store/batch-write.mock.service';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { AuthLoggedInMockDB } from 'src/app/core/store/auth/auth.mock';
import { UserStore } from 'src/app/core/store/user/user.store';
import { AccessState } from 'src/app/core/store/user/user.model';
import { provideFirebaseMock } from 'src/app/core/firebase/firebase.mock.service';
import { USER_DB } from 'src/app/core/store/user/user.mock';

/** Sets up the testing environment for ConsentComponent using render. */
async function setup(providers: Provider[] = [], seededUsers: any[] = []) {
  const user = userEvent.setup();
  const snackBarMock = {
    open: jest.fn(),
  };
  const routerMock = {
    navigate: jest.fn().mockReturnValue(Promise.resolve(true)),
    routerState: { snapshot: {} },
  };
  const activatedRouteMock = {
    snapshot: {},
  };

  const view = await render(ConsentComponent, {
    providers: [
      ...provideFirebaseMock({
        users: seededUsers,
      }),
      { provide: MatSnackBar, useValue: snackBarMock },
      { provide: BATCH_WRITE_SERVICE, useClass: BatchWriteMockService },
      { provide: Router, useValue: routerMock },
      { provide: ActivatedRoute, useValue: activatedRouteMock },
      { provide: AuthStore, useClass: AuthLoggedInMockDB },
      UserStore,
      ...providers,
    ],
  });

  const locationService = view.fixture.debugElement.injector.get(Location);
  jest.spyOn(locationService, 'prepareExternalUrl').mockImplementation((val) => `prefix-${val}`);

  return {
    user,
    fixture: view.fixture,
    navigateSpy: routerMock.navigate,
    snackBarMock,
    userStore: view.fixture.debugElement.injector.get(UserStore),
  };
}

describe('ConsentComponent', () => {
  beforeEach(() => {
    // Reset user to default state before each test
    USER_DB[0].accessState = AccessState.SUBMIT_INTEREST;
    USER_DB[0].consented = false;
  });

  it('should render consent title and research study information', async () => {
    await setup();

    expect(screen.getByRole('heading', { level: 1, name: /Research Consent and Privacy Policy/i })).toBeVisible();
    expect(screen.getByText(/What will you do in the study/i)).toBeVisible();
    expect(screen.getByRole('button', { name: /Accept and Continue/i })).toBeDisabled();
  });

  it('should enable submit button when checkbox is checked', async () => {
    const { user } = await setup();

    const checkbox = screen.getByRole('checkbox', { name: /I have read and understood/i });
    const submitBtn = screen.getByRole('button', { name: /Accept and Continue/i });

    expect(submitBtn).toBeDisabled();

    await user.click(checkbox);
    expect(submitBtn).not.toBeDisabled();
  });

  it('should update accessState and consented in userStore and navigate to /home on submit', async () => {
    USER_DB[0].accessState = AccessState.WAITING;
    USER_DB[0].consented = false;

    const { user, userStore, navigateSpy } = await setup([], [USER_DB[0]]);

    const updateSpy = jest.spyOn(userStore, 'update');

    const checkbox = screen.getByRole('checkbox', { name: /I have read and understood/i });
    const submitBtn = screen.getByRole('button', { name: /Accept and Continue/i });

    await user.click(checkbox);
    await user.click(submitBtn);

    expect(updateSpy).toHaveBeenCalledWith(USER_DB[0].__id, {
      accessState: AccessState.DONE,
      consented: true,
    });

    await waitFor(() => {
      expect(navigateSpy).toHaveBeenCalledWith(['/home']);
    });

    updateSpy.mockRestore();
  });
});
