import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, computed, Inject, input, output, inject, signal, WritableSignal, Signal, Injector, effect } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Observable } from 'rxjs';
import { filter, mergeMap } from 'rxjs/operators';
import { Router, ActivatedRoute } from '@angular/router';
import { AsyncPipe } from '@angular/common';
import { WaitlistData, SurveyData } from './early-access.model';
import { User, AccessState } from 'src/app/core/store/user/user.model';
import { handleAccess } from './early-access.guard';
import { UserContext } from 'src/app/core/store/user-context/user-context.model';
import { Timestamp, serverTimestamp } from '@angular/fire/firestore';
import { BatchWriteService, BATCH_WRITE_SERVICE } from 'src/app/core/store/batch-write.service';
import { NavbarComponent } from 'src/app/shared/navbar/navbar.component';
import { SurveyFormComponent } from './survey-form/survey-form.component';
import { WaitlistViewComponent } from './waitlist-view/waitlist-view.component';
import { MatSnackBar } from '@angular/material/snack-bar';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { UserStore } from 'src/app/core/store/user/user.store';
import { UserContextStore } from 'src/app/core/store/user-context/user-context.store';

@Component({
  selector: 'app-early-access',
  templateUrl: './early-access.component.html',
  styleUrl: './early-access.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NavbarComponent,
    AsyncPipe,
    SurveyFormComponent,
    WaitlistViewComponent,
  ],
})
export class EarlyAccessComponent implements OnInit {
  readonly authStore = inject(AuthStore);
  readonly userStore = inject(UserStore);
  readonly userContextStore = inject(UserContextStore);

  // --------------- INPUTS AND OUTPUTS ------------------

  /** The current signed in user. */
  currentUser: Signal<User> = this.authStore.user;

  // --------------- LOCAL UI STATE ----------------------

  /** Loading indicator. */
  loading: WritableSignal<boolean> = signal(false);

  // this allows the template to use the enum
  AccessState = AccessState;

  // Template constants
  appName = 'APP_NAME [Causeway]';
  appArea = 'APP_AREA [learning web development]';
  outreachLeadName = 'OUTREACH_LEAD_NAME [FirstName]';
  outreachLeadEmail = 'OUTREACH_LEAD_EMAIL [email@ucsc.edu]';


  // --------------- COMPUTED DATA -----------------------

  /** Waitlist data from app-state, user, and user-context. */
  waitlistData: Signal<WaitlistData> = computed(() => {
    const userContext = this.userContextStore.selectFirst([['__userId', '==', this.currentUser().__id]], {});
    return { currentUser: this.currentUser(), userContext };
  });

  /** Waiting position number. */
  positionText$: Observable<string> = toObservable(this.currentUser).pipe(
    filter((user: User) => !!user),
    mergeMap(async (user) => {
      try {
        const compareDate = user.joinedWaitlistAt || user._createdAt;
        if (!compareDate) return '';

        const posNum = await this.userStore.count([
          ['joinedWaitlistAt', '<=', compareDate],
          ['accessState', '==', AccessState.WAITING],
        ], {});
        return this.nth(posNum === 0 ? 1 : posNum);
      } catch (e) {
        console.error('Error calculating position:', e);
        return '';
      }
    }),
  );

  /** Waiting position number. */
  totalWaiting$: Observable<string> = toObservable(this.currentUser).pipe(
    filter((user: User) => !!user),
    mergeMap(async (user) => {
      try {
        const total = await this.userStore.count([
          ['accessState', '==', AccessState.WAITING],
        ], {});
        return `${total}`;
      } catch (e) {
        console.error('Error calculating total:', e);
        return '';
      }
    }),
  );

  /** Function for adding the appropriate suffix. */
  nth(n: number): string {
    switch (n % 10) {
      case 1: return `${n}st`;
      case 2: return `${n}nd`;
      case 3: return `${n}rd`;
      default: return `${n}th`;
    }
  }

  // --------------- EVENT HANDLING ----------------------

  /** Submit background and interests. */
  async submitInterest(formData: SurveyData) {
    try {
      await this.batch.batchWrite(async (batchConfig) => {
        await this.userStore.update(this.waitlistData().currentUser.__id, {
          accessState: AccessState.WAITING,
          joinedWaitlistAt: Timestamp.now(),
        }, { batchConfig });

        if (this.waitlistData().userContext) {
          this.userContextStore.update(this.waitlistData().userContext.__id, {
            questionOne: formData.questionOne ?? '',
            questionTwo: formData.questionTwo ?? '',
          }, { batchConfig });
        } else {
          this.userContextStore.add({
            __userId: this.waitlistData().currentUser.__id,
            questionOne: formData.questionOne ?? '',
            questionTwo: formData.questionTwo ?? '',
          }, { batchConfig });
        }
      }, {
        loading: this.loading,
        snackBarConfig: {
          successMessage: 'Submitted interest form!',
          failureMessage: 'Failed to submit response',
          undoOnAction: true,
          config: { duration: 3000 },
        },
      });
    } catch (e) {
      console.error(e);
    }
  }

  // --------------- OTHER -------------------------------

  constructor(
    private router: Router,
    private route: ActivatedRoute,
    private snackBar: MatSnackBar,
    @Inject(BATCH_WRITE_SERVICE) private batch: BatchWriteService,
    private injector: Injector,
  ) {
    // Redirect users who have progressed past the early-access stage (i.e. neither
    // submitting interest nor waiting) to the consent page. The consent page's own
    // auth guard handles whether the user has already consented and should be
    // redirected further downstream.
    effect(() => {
      const user = this.currentUser();
      handleAccess(user, this.router, this.route.snapshot, this.router.routerState.snapshot);
    });
  }

  // --------------- LOAD AND CLEANUP --------------------

  ngOnInit() {
    this.userContextStore.load([['__userId', '==', this.currentUser().__id]], {});
  }
}
