import { Component, OnInit, ChangeDetectionStrategy, input, output, inject, WritableSignal, Signal, signal, computed, Inject, Injector } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatTable, MatColumnDef, MatHeaderCellDef, MatHeaderCell, MatCellDef, MatCell, MatHeaderRowDef, MatHeaderRow, MatRowDef, MatRow } from '@angular/material/table';
import { MatMenuTrigger, MatMenu, MatMenuItem } from '@angular/material/menu';
import { MatIcon } from '@angular/material/icon';
import { MatButton } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSortModule, Sort } from '@angular/material/sort';
import { User, AccessState } from 'src/app/core/store/user/user.model';
import { AdminRow } from '../admin-user-list.component';

@Component({
  selector: 'app-admin-user-table',
  templateUrl: './admin-user-table.component.html',
  styleUrl: './admin-user-table.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    MatTable,
    MatColumnDef,
    MatHeaderCellDef,
    MatHeaderCell,
    MatCellDef,
    MatCell,
    MatHeaderRowDef,
    MatHeaderRow,
    MatRowDef,
    MatRow,
    MatMenuTrigger,
    MatMenu,
    MatMenuItem,
    MatIcon,
    MatButton,
    MatTooltipModule,
    MatSortModule,
  ],
})
export class AdminUserTableComponent implements OnInit {
  // --------------- INPUTS AND OUTPUTS ------------------

  /** The user data to display. */
  dataSource = input.required<AdminRow[]>();

  /** Columns to render. */
  displayedColumns = input.required<string[]>();

  /** Available access states for the dropdown menu. */
  accessOptions = input.required<AccessState[]>();

  /** Whether to enable table sorting. */
  sortable = input<boolean>(false);

  /** The currently active sort column. */
  sortActive = input<string>('');

  /** The current sort direction. */
  sortDirection = input<string>('');

  /** Whether to show the state filter in the column header. */
  showFilter = input<boolean>(false);

  /** The current filter state. */
  filterState = input<AccessState | 'ALL'>('ALL');

  /** Emitted when the user changes sorting. */
  sortChange = output<Sort>();

  /** Emitted when the user changes an access state. */
  updateState = output<{user: User, key: string, value: AccessState}>();

  /** Emitted when the user changes the state filter. */
  filterChange = output<AccessState | 'ALL'>();

  // --------------- LOCAL UI STATE ----------------------

  // --------------- COMPUTED DATA -----------------------

  // --------------- EVENT HANDLING ----------------------

  // --------------- OTHER -------------------------------

  getAccessStateIcon(state: AccessState): string {
    switch (state) {
      case AccessState.SUBMIT_INTEREST: return 'forum';
      case AccessState.WAITING: return 'pending_actions';
      case AccessState.CONSENT: return 'psychology';
      case AccessState.DONE: return 'check_circle';
      default: return 'help_outline';
    }
  }

  getAccessStateColor(state: AccessState): string {
    switch (state) {
      case AccessState.SUBMIT_INTEREST: return '#1976d2'; // Blue
      case AccessState.WAITING: return '#f57c00'; // Orange
      case AccessState.CONSENT: return '#7b1fa2'; // Purple
      case AccessState.DONE: return '#388e3c'; // Green
      default: return '#757575'; // Grey
    }
  }

  getStateDate(user: User): Date | null {
    if (user.accessState === AccessState.WAITING && user.joinedWaitlistAt) {
      return user.joinedWaitlistAt.toDate();
    }
    const timestamp = user._updatedAt || user._createdAt;
    return timestamp ? timestamp.toDate() : null;
  }

  formatAccessState(state: AccessState | 'ALL'): string {
    if (state === 'ALL') return 'All States';
    return state.replace(/^\d{2}\s*-\s*/, '');
  }

  constructor() { }

  // --------------- LOAD AND CLEANUP --------------------

  ngOnInit(): void {
  }
}
