import { Timestamp } from '@angular/fire/firestore';

export interface UserContext {
  __id: string;
  __userId: string;
  questionOne: string;
  questionTwo: string;
  _createdAt?: Timestamp;
  _updatedAt?: Timestamp;
  _deleted?: boolean;
}
