import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { Timestamp } from '@angular/fire/firestore';
import { fireEvent } from '@testing-library/dom';

import { AdminUserTableComponent } from './admin-user-table.component';
import { AccessState } from 'src/app/core/store/user/user.model';
import { AdminRow } from '../admin-user-list.component';

/** Sets up the testing environment for AdminUserTableComponent using render. */
async function setup(componentInputs: any = {}, eventSpies: any = {}) {
  const user = userEvent.setup();

  const view = await render(AdminUserTableComponent, {
    providers: [],
    componentInputs: {
      dataSource: [],
      displayedColumns: ['userName', 'questionOne', 'questionTwo', 'accessState'],
      accessOptions: Object.values(AccessState),
      ...componentInputs,
    },
    on: {
      sortChange: jest.fn(),
      updateState: jest.fn(),
      filterChange: jest.fn(),
      ...eventSpies,
    },
  });

  return {
    user,
    fixture: view.fixture,
    view,
  };
}

describe('AdminUserTableComponent', () => {
  const mockRows: AdminRow[] = [
    {
      user: {
        __id: 'u1',
        name: 'John Doe',
        email: 'john@example.com',
        accessState: AccessState.WAITING,
        isAdmin: false,
        consented: false,
        joinedWaitlistAt: Timestamp.fromDate(new Date('2026-05-20T12:00:00Z')),
        _createdAt: Timestamp.now(),
        _updatedAt: Timestamp.now(),
      },
      context: {
        __id: 'uc1',
        __userId: 'u1',
        questionOne: 'Answer to question one',
        questionTwo: 'Answer to question two',
        _createdAt: Timestamp.now(),
        _updatedAt: Timestamp.now(),
      },
    },
  ];

  it('should render empty state when no users are provided', async () => {
    await setup({ dataSource: [] });

    expect(screen.getByText('No users to display.')).toBeVisible();
  });

  it('should render table headers and user row details correctly', async () => {
    await setup({ dataSource: mockRows });

    expect(screen.queryByText('No users to display.')).not.toBeInTheDocument();

    // Check column values
    expect(screen.getByText('John Doe')).toBeVisible();
    expect(screen.getByText('Answer to question one')).toBeVisible();
    expect(screen.getByText('Answer to question two')).toBeVisible();

    // Check formatted date
    expect(screen.getByText('05.20')).toBeVisible();
  });

  it('should emit sortChange output when header is clicked and sortable is true', async () => {
    const sortChangeSpy = jest.fn();
    const { user } = await setup({
      dataSource: mockRows,
      sortable: true,
    }, {
      sortChange: sortChangeSpy,
    });

    const nameHeader = screen.getByRole('columnheader', { name: /name/i });
    // Click header to sort
    await user.click(nameHeader);

    expect(sortChangeSpy).toHaveBeenCalledWith({
      active: 'userName',
      direction: 'asc',
    });
  });

  it('should open state menu and emit updateState on selection', async () => {
    const updateStateSpy = jest.fn();
    const { user } = await setup({
      dataSource: mockRows,
    }, {
      updateState: updateStateSpy,
    });

    // Find the state icon container (which triggers the menu)
    const stateContainer = screen.getByLabelText('accessState');
    await user.click(stateContainer);

    // Click 'done' option from MatMenu
    const doneOption = await screen.findByText('done');
    await user.click(doneOption);

    expect(updateStateSpy).toHaveBeenCalledWith({
      user: mockRows[0].user,
      key: 'accessState',
      value: 'done',
    });
  });

  it('should show state filter trigger and emit filterChange when filter option is selected', async () => {
    const filterChangeSpy = jest.fn();
    const { user } = await setup({
      dataSource: mockRows,
      showFilter: true,
    }, {
      filterChange: filterChangeSpy,
    });

    // Click on the State filter button in header
    const filterBtn = screen.getByRole('button', { name: /state/i });
    await user.click(filterBtn);

    // Click 'All States' from MatMenu
    const allStatesOption = await screen.findByText('All States');
    await user.click(allStatesOption);

    expect(filterChangeSpy).toHaveBeenCalledWith('ALL');
  });

  it('should return correct visual icons and colors for helper methods', async () => {
    const { view } = await setup({ dataSource: mockRows });
    const component = view.fixture.componentInstance;

    expect(component.getAccessStateIcon(AccessState.WAITING)).toBe('pending_actions');
    expect(component.getAccessStateIcon(AccessState.DONE)).toBe('check_circle');

    expect(component.getAccessStateColor(AccessState.WAITING)).toBe('#f57c00');
    expect(component.getAccessStateColor(AccessState.DONE)).toBe('#388e3c');
  });
});
