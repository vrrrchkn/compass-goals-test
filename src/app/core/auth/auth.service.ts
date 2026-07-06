import { inject, Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { filter, switchMap, take } from 'rxjs/operators';
import { toObservable } from '@angular/core/rxjs-interop';
import { User } from '../store/user/user.model';
import { AuthStore } from '../store/auth/auth.store';
import { DATABASE_SERVICE } from '../firebase/database.service';

/**
 * Shared authentication service used by all functional guards.
 *
 * Centralises the two key observables (Firebase auth user and database User)
 * so that individual guards don't need to duplicate this setup. Every guard
 * calls `resolveUser()` to get a single-emission observable of the current
 * database user (or null if not authenticated).
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly authStore = inject(AuthStore);
  private readonly db = inject(DATABASE_SERVICE);

  /** Firebase auth user stream (null when signed out). */
  readonly afUser$ = this.db.afUser();

  /**
   * Database User record stream. Only emits once the AuthStore has loaded
   * a non-null user value. This is safe to use in guards that already know
   * the user is authenticated — it will wait until the store is populated
   * rather than emitting a stale `null`.
   */
  readonly user$: Observable<User> = toObservable(this.authStore.user).pipe(
    filter((user): user is User => !!user),
  );

  /**
   * Resolves the full database user in a single emission.
   *
   * - If the Firebase auth user exists, it first checks the synchronous
   *   signal value to bypass the async microtask delay of `toObservable`.
   *   This ensures routing guards executing immediately after a state patch
   *   do not read a stale state.
   * - If the signal is not yet populated, it waits for the AuthStore to load
   *   the database user and takes the first emission.
   * - If not authenticated, emits `null` immediately.
   *
   * This is the primary entry point for all guards.
   */
  resolveUser(): Observable<User | null> {
    return this.afUser$.pipe(
      switchMap((afUser) => {
        if (!afUser) return of(null);
        const currentUser = this.authStore.user();
        if (currentUser) return of(currentUser);
        return this.user$.pipe(take(1));
      }),
    );
  }
}
