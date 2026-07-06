import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { AdminCountPillComponent } from './admin-count-pill.component';

/** Sets up the testing environment for AdminCountPillComponent using render. */
async function setup() {
  const user = userEvent.setup();

  const view = await render(AdminCountPillComponent, {
    providers: [],
    componentInputs: {
      label: 'Sample Label',
      value: 99,
    },
    on: {},
  });

  return {
    user,
    fixture: view.fixture,
  };
}

describe('AdminCountPillComponent', () => {
  it('should render label and value correctly', async () => {
    await setup();

    expect(screen.getByText('Sample Label:')).toBeVisible();
    expect(screen.getByText('99')).toBeVisible();
  });
});
