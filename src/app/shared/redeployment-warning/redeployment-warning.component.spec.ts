import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { Subject } from 'rxjs';
import { Provider } from '@angular/core';

import { RedeploymentWarningComponent } from './redeployment-warning.component';
import { DetectRedeploymentService } from './redeployment-warning.service';

/** Sets up the testing environment for RedeploymentWarningComponent using render. */
async function setup() {
  const user = userEvent.setup();
  const redeployedSubject = new Subject<void>();
  const detectRedeploymentMock = {
    redeployed: jest.fn().mockReturnValue(redeployedSubject.asObservable()),
    refresh: jest.fn(),
  };

  const view = await render(RedeploymentWarningComponent, {
    imports: [],
    providers: [
      { provide: DetectRedeploymentService, useValue: detectRedeploymentMock },
    ],
  });

  return {
    user,
    fixture: view.fixture,
    detectRedeploymentMock,
    redeployedSubject,
  };
}

describe('RedeploymentWarningComponent', () => {
  it('should not show warning initially', async () => {
    await setup();
    expect(screen.queryByText(/This version is out of date/i)).toBeNull();
  });

  it('should show warning when redeployment is detected, and close it when clicked', async () => {
    const { user, redeployedSubject, fixture } = await setup();

    // Trigger redeployment
    redeployedSubject.next();
    fixture.detectChanges();

    // Warning should be visible
    expect(screen.getByText(/This version is out of date/i)).toBeVisible();

    // Click close icon
    const closeBtn = screen.getByRole('img');
    await user.click(closeBtn);

    // Warning should be hidden
    expect(screen.queryByText(/This version is out of date/i)).toBeNull();
  });

  it('should call refresh on the service when Update Now is clicked', async () => {
    const { user, redeployedSubject, detectRedeploymentMock, fixture } = await setup();

    // Trigger redeployment
    redeployedSubject.next();
    fixture.detectChanges();

    const updateBtn = screen.getByRole('button', { name: /Update Now/i });
    await user.click(updateBtn);

    expect(detectRedeploymentMock.refresh).toHaveBeenCalled();
  });
});
