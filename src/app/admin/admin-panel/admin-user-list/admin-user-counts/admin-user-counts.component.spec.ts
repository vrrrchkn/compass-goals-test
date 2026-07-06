import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { AdminUserCountsComponent } from './admin-user-counts.component';

/** Sets up the testing environment for AdminUserCountsComponent using render. */
async function setup(eventSpies: any = {}) {
  const user = userEvent.setup();

  const view = await render(AdminUserCountsComponent, {
    providers: [],
    componentInputs: {
      counts: {
        submitInterest: 5,
        waiting: 12,
        consent: 7,
        done: 22,
      },
    },
    on: {
      refresh: jest.fn(),
      ...eventSpies,
    },
  });

  return {
    user,
    fixture: view.fixture,
  };
}

describe('AdminUserCountsComponent', () => {
  it('should render all count pills with correct values', async () => {
    await setup();

    expect(screen.getByText('Interested:')).toBeVisible();
    expect(screen.getByText('5')).toBeVisible();

    expect(screen.getByText('Waitlist:')).toBeVisible();
    expect(screen.getByText('12')).toBeVisible();

    expect(screen.getByText('Consent:')).toBeVisible();
    expect(screen.getByText('7')).toBeVisible();

    expect(screen.getByText('Done:')).toBeVisible();
    expect(screen.getByText('22')).toBeVisible();
  });

  it('should emit refresh output when refresh button is clicked', async () => {
    const refreshSpy = jest.fn();
    const { user } = await setup({ refresh: refreshSpy });

    const refreshBtn = screen.getByRole('button', { name: /refresh/i });
    await user.click(refreshBtn);

    expect(refreshSpy).toHaveBeenCalled();
  });
});
