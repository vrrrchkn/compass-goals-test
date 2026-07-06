import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';
import { Provider } from '@angular/core';
import { Timestamp } from '@angular/fire/firestore';
import { of } from 'rxjs';

import { EarlyAccessComponent } from './early-access.component';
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
import { USER_DB } from 'src/app/core/store/user/user.mock';

/** Sets up the testing environment for EarlyAccessComponent using render. */
async function setup(providers: Provider[] = [], seededUsers: any[] = []) {
  const user = userEvent.setup();
  const snackBarMock = {
    open: jest.fn().mockReturnValue({
      onAction: () => of(),
    }),
  };
  const routerMock = {
    navigate: jest.fn(),
    routerState: { snapshot: {} },
  };
  const activatedRouteMock = {
    snapshot: {},
  };

  const view = await render(EarlyAccessComponent, {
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
      UserContextStore,
      ...providers,
    ],
  });

  return {
    user,
    fixture: view.fixture,
    routerMock,
    snackBarMock,
    batchWriteMock: view.fixture.debugElement.injector.get(BATCH_WRITE_SERVICE) as any,
  };
}

describe('EarlyAccessComponent', () => {
  beforeEach(() => {
    // Default mock user to submit interest state
    USER_DB[0].accessState = AccessState.SUBMIT_INTEREST;
    USER_DB[0].joinedWaitlistAt = undefined;
  });

  it('should render the interest survey form when access state is SUBMIT_INTEREST', async () => {
    await setup();

    expect(screen.getByText(/Please help us understand/i)).toBeVisible();
    expect(screen.getByRole('button', { name: /Submit/i })).toBeDisabled();
  });

  it('should enforce minLength validators on survey inputs', async () => {
    const { user } = await setup();

    const textareas = screen.getAllByRole('textbox');
    const q1Input = textareas[0];
    const topicsInput = textareas[1];
    const submitBtn = screen.getByRole('button', { name: /Submit/i });

    // Under minLength 25 for first textarea
    await user.type(q1Input, 'too short');
    // Under minLength 50 for second textarea
    await user.type(topicsInput, 'this is also way too short to meet the validator requirement.');

    expect(submitBtn).toBeDisabled();

    // Make first valid (25+ chars)
    await user.clear(q1Input);
    await user.type(q1Input, 'This input has more than twenty five characters now.');
    // Make second valid (50+ chars)
    await user.clear(topicsInput);
    await user.type(topicsInput, 'This second input is now sufficiently long enough to reach fifty characters easily.');

    expect(submitBtn).not.toBeDisabled();
  });

  it('should perform batch write and update accessState and user context on submit', async () => {
    const { user, batchWriteMock, snackBarMock } = await setup();

    const writeSpy = jest.spyOn(batchWriteMock, 'batchWrite');

    const textareas = screen.getAllByRole('textbox');
    await user.type(textareas[0], 'This is the first input text for question one.');
    await user.type(textareas[1], 'This is the second input text for primary topics of interest and hurdles.');

    const submitBtn = screen.getByRole('button', { name: /Submit/i });
    await user.click(submitBtn);

    // Verify batchWrite called
    expect(writeSpy).toHaveBeenCalled();

    // Verify that the timestamp passed to users doc update is an instance of Timestamp from @angular/fire/firestore
    const batchFn = writeSpy.mock.calls[0][0] as any;
    const dummyBatch = {
      update: jest.fn(),
      set: jest.fn(),
      delete: jest.fn(),
      commit: jest.fn(),
    };
    await batchFn({
      batch: dummyBatch as any,
      revertBatch: dummyBatch as any,
      patchFns: [],
      revertFns: [],
      dbRevertFns: [],
    });
    const updateCall = dummyBatch.update.mock.calls.find((call) => call[0].path.startsWith('users/'));
    expect(updateCall).toBeDefined();
    const changes = updateCall[1];
    expect(changes.joinedWaitlistAt).toBeInstanceOf(Timestamp);

    // Verify success notification shown with Undo action
    await waitFor(() => {
      expect(snackBarMock.open).toHaveBeenCalledWith('Submitted interest form!', 'Undo', expect.any(Object));
    });

    writeSpy.mockRestore();
  });

  it('should render waitlist card and display correct position when accessState is WAITING', async () => {
    // Seed database with two waitlisted users to verify position calculation
    const time1 = Timestamp.fromDate(new Date('2026-05-10T12:00:00Z'));
    const time2 = Timestamp.fromDate(new Date('2026-05-15T12:00:00Z'));

    // Mutate the auth store user to WAITING (joined at time2)
    USER_DB[0].accessState = AccessState.WAITING;
    USER_DB[0].joinedWaitlistAt = time2;

    const testUsers = [
      USER_DB[0],
      {
        __id: 'u2',
        name: 'Another Waiting User',
        email: 'u2@example.com',
        accessState: AccessState.WAITING,
        isAdmin: false,
        consented: false,
        joinedWaitlistAt: time1, // joined earlier
        _createdAt: time1,
        _updatedAt: time1,
        _deleted: false,
      },
    ];

    await setup([], testUsers);

    // Should display waitlist stats by waiting for the async position text to render
    expect(await screen.findByText(/2nd/i)).toBeVisible();
    expect(screen.getByText(/of 2 on the waitlist/i)).toBeVisible();
  });
});
