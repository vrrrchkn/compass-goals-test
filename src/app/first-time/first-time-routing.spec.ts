import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '../core/auth/auth.service';
import { routes } from '../app.routes';
import { of } from 'rxjs';
import { AccessState, User } from '../core/store/user/user.model';
import { DATABASE_SERVICE } from '../core/firebase/database.service';
import { FirebaseMockService } from '../core/firebase/firebase.mock.service';
import { BatchWriteMockService } from '../core/store/batch-write.mock.service';
import { BATCH_WRITE_SERVICE } from '../core/store/batch-write.service';
import { LOG_SERVICE, LogInDevService } from '../core/analytics/log.service';
import { AuthStore } from '../core/store/auth/auth.store';
import { signal } from '@angular/core';

import { createMockUser } from '../core/store/user/user.mock';

describe('First-Time / Onboarding Routing', () => {
  let harness: RouterTestingHarness;
  let router: Router;
  let mockAuthService: { resolveUser: jest.Mock };
  let mockUserSignal: any;

  beforeEach(async () => {
    mockAuthService = {
      resolveUser: jest.fn().mockReturnValue(of(null)),
    };
    mockUserSignal = signal(null);

    await TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthService, useValue: mockAuthService },
        { provide: AuthStore, useValue: { user: mockUserSignal } },
        { provide: DATABASE_SERVICE, useClass: FirebaseMockService },
        { provide: BATCH_WRITE_SERVICE, useClass: BatchWriteMockService },
        { provide: LOG_SERVICE, useClass: LogInDevService },
      ],
    }).compileComponents();

    harness = await RouterTestingHarness.create();
    router = TestBed.inject(Router);
  });

  describe('Waitlisted User (SUBMIT_INTEREST)', () => {
    beforeEach(() => {
      const u = createMockUser({ accessState: AccessState.SUBMIT_INTEREST, consented: false });
      mockAuthService.resolveUser.mockReturnValue(of(u));
      mockUserSignal.set(u);
    });

    it('should allow navigation to /early-access', async () => {
      await harness.navigateByUrl('/early-access');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/early-access');
    });

    it('should intercept navigation to /consent and redirect to /early-access', async () => {
      await harness.navigateByUrl('/consent');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/early-access');
    });

    it('should intercept navigation to /home and redirect to /early-access', async () => {
      await harness.navigateByUrl('/home');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/early-access');
    });
  });

  describe('Cleared Waitlist, Needs Consent (CONSENT)', () => {
    beforeEach(() => {
      const u = createMockUser({ accessState: AccessState.CONSENT, consented: false });
      mockAuthService.resolveUser.mockReturnValue(of(u));
      mockUserSignal.set(u);
    });

    it('should allow navigation to /consent', async () => {
      await harness.navigateByUrl('/consent');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/consent');
    });

    it('should intercept navigation to /early-access and redirect to /consent', async () => {
      await harness.navigateByUrl('/early-access');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/consent');
    });

    it('should intercept navigation to /home and redirect to /consent', async () => {
      await harness.navigateByUrl('/home');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/consent');
    });
  });

  describe('Fully Consented User (DONE)', () => {
    beforeEach(() => {
      const fullyOnboardedUser = createMockUser({ accessState: AccessState.DONE, consented: true });
      mockAuthService.resolveUser.mockReturnValue(of(fullyOnboardedUser));
      mockUserSignal.set(fullyOnboardedUser);
    });

    it('should allow navigation to /home', async () => {
      await harness.navigateByUrl('/home');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/home');
    });

    it('should intercept navigation to /early-access and redirect to /consent, which redirects to /home', async () => {
      // earlyAccessGuard redirects to /consent, consentGuard redirects to /home
      await harness.navigateByUrl('/early-access');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/home');
    });

    it('should intercept navigation to /consent and redirect to /home', async () => {
      await harness.navigateByUrl('/consent');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/home');
    });
  });
});
