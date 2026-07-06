import { Component, ChangeDetectionStrategy, inject, Signal, Injector } from '@angular/core';

import { User } from 'src/app/core/store/user/user.model';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { HeroComponent } from './hero/hero.component';

@Component({
  selector: 'app-landing',
  templateUrl: './landing.component.html',
  styleUrl: './landing.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HeroComponent],
})
export class LandingComponent {
  readonly authStore = inject(AuthStore);

  // --------------- INPUTS AND OUTPUTS ------------------

  /** The current signed in user. */
  currentUser: Signal<User> = this.authStore.user;

  // --------------- COMPUTED DATA -----------------------

  // --------------- EVENT HANDLING ----------------------

  /** Login the user. */
  login() {
    this.authStore.login('google.com');
  }

  // --------------- OTHER -------------------------------

  constructor(
    private injector: Injector,
  ) {
  }
}
