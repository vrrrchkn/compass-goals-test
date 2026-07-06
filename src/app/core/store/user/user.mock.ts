import { Timestamp } from '@angular/fire/firestore';
import { withEntitiesForMockDB } from '../app.store';
import { signalStore } from '@ngrx/signals';
import { User, AccessState } from './user.model';

export const UserMockDB = signalStore(
  { providedIn: 'root' },
  withEntitiesForMockDB<User>('users'),
);

export function createMockUser(overrides?: Partial<User>): User {
  return {
    __id: 'mock-user-id',
    email: 'mock@example.com',
    name: 'Mock User',
    isAdmin: false,
    accessState: AccessState.DONE,
    consented: true,
    _createdAt: Timestamp.now(),
    _updatedAt: Timestamp.now(),
    _deleted: false,
    ...overrides,
  };
}

export const MOCK_USER_WAITING: User = {
  __id: 'u1',
  name: 'Alice Waiting',
  email: 'alice@example.com',
  accessState: AccessState.WAITING,
  isAdmin: false,
  consented: false,
  _createdAt: Timestamp.now(),
  _updatedAt: Timestamp.now(),
  _deleted: false,
};

export const MOCK_USER_DONE: User = {
  __id: 'u2',
  name: 'Bob Done',
  email: 'bob@example.com',
  accessState: AccessState.DONE,
  isAdmin: false,
  consented: false,
  _createdAt: Timestamp.now(),
  _updatedAt: Timestamp.now(),
  _deleted: false,
};

export const MOCK_USER_LIST: User[] = [
  MOCK_USER_WAITING,
  MOCK_USER_DONE,
];

export const USER_DB: User[] = [
  {
    __id: '1',
    email: 'a@sample.com',
    name: 'User A',
    photoURL: 'http://loremflickr.com/100/100?lock=1',
    isAdmin: true,
    consented: false,
    accessState: AccessState.SUBMIT_INTEREST,
    _createdAt: Timestamp.now(),
    _updatedAt: Timestamp.now(),
    _deleted: false,
  },
  ...MOCK_USER_LIST,
];

