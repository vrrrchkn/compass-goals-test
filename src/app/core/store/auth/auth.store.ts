import { Inject, inject, effect, Injector, computed } from '@angular/core';
import { signalStore, patchState, withState, withMethods, withComputed } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { User, AccessState } from '../user/user.model';
import { DATABASE_SERVICE, DatabaseService } from '../../firebase/database.service';
import { firstValueFrom, EMPTY, of, pipe, from } from 'rxjs';
import { tap, catchError, switchMap, map } from 'rxjs/operators';
import { Router } from '@angular/router';
import { UserStore } from '../user/user.store';
import { toObservable } from '@angular/core/rxjs-interop';
import { setEntity } from '@ngrx/signals/entities';

type State = {
  afUser: { uid: string, email: string, displayName: string, photoURL: string } | null;
  isLoadingLogin: boolean;
}

const initialState: State = {
  afUser: null,
  isLoadingLogin: false,
};

export const AuthStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withComputed((store, userStore = inject(UserStore)) => ({
    user: computed(() => {
      const afUser = store.afUser();
      if (!afUser) return null;
      return userStore.selectEntity(afUser.uid) || null;
    }),
  })),
  withMethods((store, db = inject(DATABASE_SERVICE), router = inject(Router), userStore = inject(UserStore), injector = inject(Injector)) => {
    return {
      loadAuth: rxMethod<void>(
        pipe(
          // 1. Listen for changes in the authenticated Firebase user.
          // This emits immediately if a user is already signed in (from local cache/cookie),
          // or emits whenever they log in or out.
          switchMap(() => db.afUser().pipe(
            catchError((e) => {
              console.error(e);
              return EMPTY;
            }),
          )),

          // 2. Load the corresponding database User record.
          switchMap((afUser) => {
            if (afUser) {
              // We perform a blocking 'load()' first to ensure the UserStore is populated
              // with the database user data before we continue. This ensures the 'user'
              // computed signal is populated instantly for any route guards.
              return from(userStore.load([['__id', '==', afUser.uid]], {})).pipe(
                switchMap(() => {
                  // After the initial load completes, we set up a background 'stream()'.
                  // This ensures the UserStore stays continuously in sync with any
                  // real-time backend database updates (e.g. from cloud functions).
                  userStore.stream([['__id', '==', afUser.uid]], {}, injector);

                  // Pass the afUser down the pipe to the tap() handler.
                  return of(afUser);
                }),
                catchError((e) => {
                  console.error('[AuthStore loadAuth] streamEntity error:', e);
                  return EMPTY;
                }),
              );
            } else {
              // If signed out, just pass null down.
              return of(null);
            }
          }),

          // 3. Update the local AuthStore state and handle brand new signups.
          tap(async (afUser: State['afUser']) => {
            if (!afUser) {
              patchState(store, { afUser: null });
            } else {
              patchState(store, { afUser });
              const dbUser = userStore.selectEntity(afUser.uid);

              if (!dbUser) {
                // afUser exists but dbUser doesn't exist yet, we should create it
                const newUser = {
                  __id: afUser.uid,
                  email: afUser.email,
                  name: afUser.displayName || afUser.email,
                  photoURL: afUser.photoURL || null,
                  isAdmin: false,
                  consented: false,
                  accessState: AccessState.SUBMIT_INTEREST,
                };
                try {
                  await db.addEntity('users', newUser);
                } catch (e) {
                  console.error(`[AuthStore loadAuth] Error creating new user:`, e);
                }
              }
            }
          }),
        )),
      async login(provider: string, params: {
        scope?: string,
        doNotRoute: boolean
      } = { doNotRoute: false }): Promise<void> {
        patchState(store, { isLoadingLogin: true });

        try {
          const loginResult = await db.login(provider, params.scope);
          const afUser = loginResult.user;
          patchState(store, { afUser });

          const dbUser: User = await db.getEntity('users', afUser.uid);

          const navLocation = ['/home'];
          // update the user if there is already a dbUser
          if (dbUser) {
            const changes = {
              email: afUser.email,
              name: afUser.displayName || afUser.email,
              photoURL: afUser.photoURL || null,
            };
            try {
              await userStore.update(dbUser.__id, changes);

              if (!params || !params.doNotRoute) {
                router.navigate(navLocation, { queryParamsHandling: 'preserve' });
              }
            } catch (e) {
              console.error(e);
              throw e;
            }
          } else {
            const newUser = {
              __id: afUser.uid,
              email: afUser.email,
              name: afUser.displayName || afUser.email,
              photoURL: afUser.photoURL || null,
              isAdmin: false,
              consented: false,
              accessState: AccessState.SUBMIT_INTEREST,
            };
            try {
              await userStore.add(newUser);

              if (!params || !params.doNotRoute) {
                router.navigate(navLocation, { queryParamsHandling: 'preserve' });
              }
            } catch (e) {
              console.error(`[AuthStore login] Error creating new user:`, e);
              throw e;
            }
          }
        } catch (e) {
          switch (e.code) {
            case 'auth/account-exists-with-different-credential': {
              db.loginLink(e);
            }
          }
          throw e;
        } finally {
          patchState(store, { isLoadingLogin: false });
        }
      },
      async logout(params?: { doNotRoute: boolean }): Promise<void> {
        try {
          await db.logout();
          if (!params || !params.doNotRoute) {
            router.navigate(['/landing']);
          }
        } catch (e) {
          console.error(e);
          throw e;
        }
      },
    };
  }),
);
