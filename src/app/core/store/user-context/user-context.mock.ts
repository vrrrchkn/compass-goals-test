import { Timestamp } from '@angular/fire/firestore';
import { UserContext } from './user-context.model';
import { withEntitiesForMockDB } from '../app.store';
import { signalStore } from '@ngrx/signals';
import { USER_DB } from '../user/user.mock';

export const UserContextMockDB = signalStore(
  { providedIn: 'root' },
  withEntitiesForMockDB<UserContext>('userContexts'),
);

export const MOCK_USERCONTEXT_WAITING: UserContext = {
  __id: 'uc-waiting',
  __userId: 'u1',
  questionOne: 'Response to question one',
  questionTwo: 'Response to question two',
  _createdAt: Timestamp.now(),
  _updatedAt: Timestamp.now(),
  _deleted: false,
};

export const MOCK_USERCONTEXT_LIST: UserContext[] = [
  MOCK_USERCONTEXT_WAITING,
];

export const USERCONTEXT_DB = [
  {
    __id: 'uc1',
    __userId: USER_DB[0].__id,
    questionOne: 'test',
    questionTwo: 'test',
    _createdAt: Timestamp.now(),
    _updatedAt: Timestamp.now(),
    _deleted: false,
  },
  ...MOCK_USERCONTEXT_LIST,
];


