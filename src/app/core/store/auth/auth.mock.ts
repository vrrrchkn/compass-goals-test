import { signalStore, patchState, withState, withMethods, withComputed } from '@ngrx/signals';
import { computed, inject, Injector } from '@angular/core';
import { UserMockDB, USER_DB } from '../user/user.mock';
import { environment } from '../../../../environments/environment';
import { User } from '../user/user.model';

const savedUser = environment.cacheMockData ? localStorage.getItem('mockUser') : null;
const initialUser = savedUser ? JSON.parse(savedUser) : null;

export const AuthMockDB = signalStore(
  { providedIn: 'root' },
  withState({
    afUser: (initialUser ? {
      uid: initialUser.uid || initialUser.__id,
      email: initialUser.email,
      displayName: initialUser.displayName || initialUser.name,
      photoURL: initialUser.photoURL,
    } : null) as { uid: string; email: string; displayName: string; photoURL: string } | null,
    isLoadingLogin: false,
  }),
  withComputed((store) => {
    const injector = inject(Injector);
    return {
      user: computed(() => {
        const afUser = store.afUser();
        if (!afUser) return null;
        const userStore = injector.get(UserMockDB);
        return userStore.selectEntity(afUser.uid) || USER_DB.find((u) => u.__id === afUser.uid) || null;
      }),
    };
  }),
  withMethods((store) => ({
    login() {
      const afUser = {
        uid: USER_DB[0].__id,
        email: USER_DB[0].email,
        displayName: USER_DB[0].name,
        photoURL: USER_DB[0].photoURL || '',
      };
      if (environment.cacheMockData) {
        localStorage.setItem('mockUser', JSON.stringify(afUser));
      }
      patchState(store, { afUser });
    },
    logout() {
      if (environment.cacheMockData) {
        localStorage.removeItem('mockUser');
      }
      patchState(store, { afUser: null });
    },
  })),
);

export const AuthLoggedInMockDB = signalStore(
  { providedIn: 'root' },
  withState({
    afUser: {
      uid: USER_DB[0].__id,
      email: USER_DB[0].email,
      displayName: USER_DB[0].name,
      photoURL: USER_DB[0].photoURL || '',
    } as { uid: string; email: string; displayName: string; photoURL: string } | null,
    isLoadingLogin: false,
  }),
  withComputed((store) => {
    const injector = inject(Injector);
    return {
      user: computed(() => {
        const afUser = store.afUser();
        if (!afUser) return null;
        const userStore = injector.get(UserMockDB);
        return userStore.selectEntity(afUser.uid) || USER_DB.find((u) => u.__id === afUser.uid) || null;
      }),
    };
  }),
  withMethods((store) => ({
    login() {
      patchState(store, {
        afUser: {
          uid: USER_DB[0].__id,
          email: USER_DB[0].email,
          displayName: USER_DB[0].name,
          photoURL: USER_DB[0].photoURL || '',
        },
      });
    },
    logout() {
      patchState(store, { afUser: null });
    },
  })),
);
