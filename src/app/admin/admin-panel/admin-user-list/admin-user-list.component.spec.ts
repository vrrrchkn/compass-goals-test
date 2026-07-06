import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Provider } from '@angular/core';

import { AdminUserListComponent } from './admin-user-list.component';
import { DATABASE_SERVICE } from 'src/app/core/firebase/database.service';
import { FirebaseMockService } from 'src/app/core/firebase/firebase.mock.service';
import { BATCH_WRITE_SERVICE } from 'src/app/core/store/batch-write.service';
import { BatchWriteMockService } from 'src/app/core/store/batch-write.mock.service';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { AuthLoggedInMockDB } from 'src/app/core/store/auth/auth.mock';
import { UserStore } from 'src/app/core/store/user/user.store';
import { UserContextStore } from 'src/app/core/store/user-context/user-context.store';
import { AccessState } from 'src/app/core/store/user/user.model';
import { provideFirebaseMock } from 'src/app/core/firebase/firebase.mock.service';
import { MOCK_USER_LIST } from 'src/app/core/store/user/user.mock';
import { MOCK_USERCONTEXT_LIST } from 'src/app/core/store/user-context/user-context.mock';

/** Sets up the testing environment for AdminUserListComponent using render. */
async function setup(providers: Provider[] = [], seededUsers: any[] = [], seededUserContexts: any[] = []) {
  const user = userEvent.setup();
  const snackBarMock = {
    open: jest.fn(),
  };

  const view = await render(AdminUserListComponent, {
    providers: [
      ...provideFirebaseMock({
        users: seededUsers,
        userContexts: seededUserContexts,
      }),
      { provide: MatSnackBar, useValue: snackBarMock },
      { provide: BATCH_WRITE_SERVICE, useClass: BatchWriteMockService },
      { provide: AuthStore, useClass: AuthLoggedInMockDB },
      UserStore,
      UserContextStore,
      ...providers,
    ],
  });

  return {
    user,
    fixture: view.fixture,
    snackBarMock,
    dbService: view.fixture.debugElement.injector.get(FirebaseMockService),
    userStore: view.fixture.debugElement.injector.get(UserStore),
  };
}

describe('AdminUserListComponent', () => {
  it('should fetch database counts on init and render count pills', async () => {
    await setup([], MOCK_USER_LIST, MOCK_USERCONTEXT_LIST);

    // Wait for the asynchronous count queries in refreshCounts() to complete
    await waitFor(() => {
      expect(screen.getByText('Interested:')).toBeVisible();
      expect(screen.getByText('Waitlist:')).toBeVisible();
      expect(screen.getByText('Consent:')).toBeVisible();
      expect(screen.getByText('Done:')).toBeVisible();
    });
  });

  it('should stream waiting users and other users into their respective tables', async () => {
    await setup([], MOCK_USER_LIST, MOCK_USERCONTEXT_LIST);

    // Wait for streams to populate and display user rows
    expect(await screen.findByText('Alice Waiting')).toBeVisible();
    expect(screen.getByText('Bob Done')).toBeVisible();

    // Verify user context data is rendered (questionOne / questionTwo) with findByText to allow async resolution
    expect(await screen.findByText('Answer to question one')).toBeVisible();
    expect(screen.getByText('technical coaching')).toBeVisible();
  });

  it('should handle pagination limit state updates when clicking Load More', async () => {
    const { fixture, userStore } = await setup([], MOCK_USER_LIST, MOCK_USERCONTEXT_LIST);

    const streamSpy = jest.spyOn(userStore, 'stream');
    const compInstance = fixture.componentInstance;

    compInstance.loadMore();
    expect(compInstance.limitState()).toBe(40);
    expect(streamSpy).toHaveBeenCalled();

    compInstance.loadMoreOther();
    expect(compInstance.otherLimitState()).toBe(40);

    streamSpy.mockRestore();
  });

  it('should call userStore update and display confirmation snackbar when access state is changed', async () => {
    const { fixture, userStore, snackBarMock } = await setup([], MOCK_USER_LIST, MOCK_USERCONTEXT_LIST);

    const updateSpy = jest.spyOn(userStore, 'update').mockResolvedValue(undefined as any);

    // Wait for Bob Done row to render
    expect(await screen.findByText('Bob Done')).toBeVisible();

    const compInstance = fixture.componentInstance;
    await compInstance.updateState(MOCK_USER_LIST[0], 'accessState', AccessState.DONE);

    expect(updateSpy).toHaveBeenCalledWith('u1', { accessState: AccessState.DONE });
    expect(snackBarMock.open).toHaveBeenCalledWith("Set Alice Waiting's accessState to done", '', { duration: 3000 });

    updateSpy.mockRestore();
  });
});
