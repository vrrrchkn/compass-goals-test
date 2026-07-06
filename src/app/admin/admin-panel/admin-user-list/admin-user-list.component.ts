import { Component, OnInit, ChangeDetectionStrategy, inject, Signal, signal, computed, effect, Injector } from '@angular/core';
import { User, AccessState } from '../../../core/store/user/user.model';
import { AuthStore } from '../../../core/store/auth/auth.store';
import { UserStore } from '../../../core/store/user/user.store';
import { MatSnackBar } from '@angular/material/snack-bar';
import { BatchWriteService, BATCH_WRITE_SERVICE } from 'src/app/core/store/batch-write.service';
import { UserContextStore, StreamUserContext } from '../../../core/store/user-context/user-context.store';
import { DATABASE_SERVICE } from '../../../core/firebase/database.service';
import { UserContext } from '../../../core/store/user-context/user-context.model';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { Sort } from '@angular/material/sort';
import { MatButton } from '@angular/material/button';
import { AdminUserCountsComponent } from './admin-user-counts/admin-user-counts.component';
import { AdminUserTableComponent } from './admin-user-table/admin-user-table.component';

export interface AdminRow {
  user: User;
  context: UserContext | undefined;
}

// If you add other columns, update this, e.g. AccessState | string | boolean;
type UpdateValueTypes = AccessState;

/**
 * Displays the user management table with filtering and sorting.
 * Allows admins to view all users and update their access states.
 */
@Component({
  selector: 'app-admin-user-list',
  templateUrl: './admin-user-list.component.html',
  styleUrl: './admin-user-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    MatIcon,
    MatTooltip,
    MatButton,
    AdminUserCountsComponent,
    AdminUserTableComponent,
  ],
})
export class AdminUserListComponent implements OnInit {
  readonly userStore = inject(UserStore);
  readonly userContextStore = inject(UserContextStore);
  readonly db = inject(DATABASE_SERVICE);
  readonly injector = inject(Injector);

  // --------------- LOCAL UI STATE ----------------------

  filterState = signal<AccessState | 'ALL'>('ALL');
  limitState = signal(20);

  otherSortState = signal<Sort>({ active: '_updatedAt', direction: 'desc' });
  otherLimitState = signal(20);
  counts = signal({ submitInterest: 0, waiting: 0, consent: 0, done: 0 });


  /** Access options for menu sorted alphabetically. */
  accessOptions: AccessState[] = Object.keys(AccessState)
    .map((k) => AccessState[k] as AccessState)
    .sort((a, b) => {
      if (a > b) {
        return 1;
      } else if (a < b) {
        return -1;
      } else {
        return 0;
      }
    });

  /** Columns to display in the table */
  displayedColumns = ['userName', 'questionOne', 'questionTwo', 'accessState'];

  // --------------- COMPUTED DATA -----------------------

  /** Get array of all waiting users and their context. */
  waitingUsers: Signal<AdminRow[]> = computed(() => {
    // Fetch all users locally to perform client-side sort and filter
    const users = this.userStore.selectEntities([
      ['accessState', '==', AccessState.WAITING],
    ], {});

    const rows = users.map((user) => {
      const context = this.userContextStore.selectFirst([['__userId', '==', user.__id]], {});
      return { user, context };
    });

    return rows;
  });

  /** Get array of all other users and their context. */
  otherUsersFetchedCount = computed(() => {
    return this.userStore.selectEntities([
      ['accessState', 'in', [AccessState.SUBMIT_INTEREST, AccessState.CONSENT, AccessState.DONE]],
    ], {}).length;
  });

  otherUsers: Signal<AdminRow[]> = computed(() => {
    const users = this.userStore.selectEntities([
      ['accessState', 'in', [AccessState.SUBMIT_INTEREST, AccessState.CONSENT, AccessState.DONE]],
    ], {});

    let rows = users.map((user) => {
      const context = this.userContextStore.selectFirst([['__userId', '==', user.__id]], {});
      return { user, context };
    });

    const filter = this.filterState();
    if (filter !== 'ALL') {
      rows = rows.filter((r) => r.user.accessState === filter);
    }

    const sort = this.otherSortState();
    if (sort.direction) {
      rows.sort((a, b) => {
        const direction = sort.direction === 'asc' ? 1 : -1;
        switch (sort.active) {
          case 'userName': {
            const nameA = a.user.name?.toLowerCase() || '';
            const nameB = b.user.name?.toLowerCase() || '';
            return nameA.localeCompare(nameB) * direction;
          }
          case 'accessState': {
            const timeA = this.getStateDate(a.user)?.getTime() || 0;
            const timeB = this.getStateDate(b.user)?.getTime() || 0;
            return (timeA < timeB ? -1 : timeA > timeB ? 1 : 0) * direction;
          }
          case '_updatedAt': {
            const timeA = a.user._updatedAt?.toDate().getTime() || 0;
            const timeB = b.user._updatedAt?.toDate().getTime() || 0;
            return (timeA < timeB ? -1 : timeA > timeB ? 1 : 0) * direction;
          }
          default:
            return 0;
        }
      });
    }

    return rows;
  });

  onOtherSortChange(sort: Sort) {
    this.otherSortState.set(sort);
  }

  // --------------- EVENT HANDLING ----------------------

  /** Event stream for updating user accessState. */
  async updateState(user: User, key: string, value: UpdateValueTypes) {
    const data = {};
    data[key] = value;

    try {
      await this.userStore.update(user.__id, { ...data });
      this.snackBar.open(`Set ${user.name}'s ${key} to ${value}`, '', { duration: 3000 });
    } catch (e) {
      console.error(e);
      this.snackBar.open('Failed to submit response', '', { duration: 3000 });
    }
  }


  getStateDate(user: User): Date | null {
    if (user.accessState === AccessState.WAITING && user.joinedWaitlistAt) {
      return user.joinedWaitlistAt.toDate();
    }
    const timestamp = user._updatedAt || user._createdAt;
    return timestamp ? timestamp.toDate() : null;
  }

  // --------------- OTHER -------------------------------

  constructor(
    private snackBar: MatSnackBar,
  ) {
  }
  // --------------- LOAD AND CLEANUP --------------------

  ngOnInit() {
    this.refreshCounts();
    this.triggerStream();
  }

  async refreshCounts() {
    const [submitInterest, waiting, consent, done] = await Promise.all([
      this.db.count('users', [['accessState', '==', AccessState.SUBMIT_INTEREST]]),
      this.db.count('users', [['accessState', '==', AccessState.WAITING]]),
      this.db.count('users', [['accessState', '==', AccessState.CONSENT]]),
      this.db.count('users', [['accessState', '==', AccessState.DONE]]),
    ]);
    this.counts.set({ submitInterest, waiting, consent, done });
  }

  triggerStream() {
    this.userStore.stream(
      [['accessState', '==', AccessState.WAITING]],
      { limit: this.limitState(), orderBy: [['_createdAt', 'asc']] },
      this.injector,
      (user) => [StreamUserContext.create(this.userContextStore, [['__userId', '==', user.__id]], {})],
    );
    this.userStore.stream(
      [['accessState', 'in', [AccessState.SUBMIT_INTEREST, AccessState.CONSENT, AccessState.DONE]]],
      { limit: this.otherLimitState(), orderBy: [['_updatedAt', 'desc']] },
      this.injector,
      (user) => [StreamUserContext.create(this.userContextStore, [['__userId', '==', user.__id]], {})],
    );
  }


  loadMore() {
    this.limitState.update((l) => l + 20);
    this.triggerStream();
  }

  loadMoreOther() {
    this.otherLimitState.update((l) => l + 20);
    this.triggerStream();
  }
}
