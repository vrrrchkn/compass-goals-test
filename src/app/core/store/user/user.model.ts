import { Timestamp } from '@angular/fire/firestore';

/** user data */
export interface User {
  __id: string;
  _createdAt?: Timestamp;
  _updatedAt?: Timestamp;
  _deleted?: boolean;
  name: string;
  email: string;
  photoURL?: string;
  isAdmin: boolean;
  accessState: AccessState;
  consented: boolean;
  joinedWaitlistAt?: Timestamp;
  /** Admin-only: routes where auth guards are bypassed for testing/debugging. */
  adminOverridePaths?: string[];
}

export enum AccessState {
  SUBMIT_INTEREST = '01 - submit interest', // on basic interest form
  WAITING = '02 - waiting', // on waitlist for early access
  CONSENT = '03 - consent', // on consent form
  DONE = 'done', // finished with the access flow
}
