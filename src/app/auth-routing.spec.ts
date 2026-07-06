import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from './core/auth/auth.service';
import { routes } from './app.routes';
import { of } from 'rxjs';
import { AccessState, User } from './core/store/user/user.model';
import { DATABASE_SERVICE } from './core/firebase/database.service';
import { FirebaseMockService } from './core/firebase/firebase.mock.service';
import { BatchWriteMockService } from './core/store/batch-write.mock.service';
import { BATCH_WRITE_SERVICE } from './core/store/batch-write.service';
import { LOG_SERVICE, LogInDevService } from './core/analytics/log.service';
import { AuthStore } from './core/store/auth/auth.store';
import { signal } from '@angular/core';

import { createMockUser } from './core/store/user/user.mock';

describe('Core Auth Routing', () => {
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

  describe('Guest User (Unauthenticated)', () => {
    beforeEach(() => {
      mockAuthService.resolveUser.mockReturnValue(of(null));
      mockUserSignal.set(null);
    });

    it('should allow navigation to /landing', async () => {
      await harness.navigateByUrl('/landing');
      expect(router.url).toEqual('/landing');
    });

    it('should intercept navigation to /admin and redirect to /landing', async () => {
      await harness.navigateByUrl('/admin');
      // Wait for async routing to settle
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/landing'); // Note: Angular might add '?' for empty query params, or '/landing'
    });
  });

  describe('Authenticated User (Standard)', () => {
    beforeEach(() => {
      mockAuthService.resolveUser.mockReturnValue(of(createMockUser()));
      mockUserSignal.set(createMockUser());
    });

    it('should intercept navigation to /landing and redirect to /home', async () => {
      await harness.navigateByUrl('/landing');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/home');
    });

    it('should intercept navigation to /admin and redirect to /home', async () => {
      await harness.navigateByUrl('/admin');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/home');
    });
  });

  describe('Admin User', () => {
    beforeEach(() => {
      mockAuthService.resolveUser.mockReturnValue(of(createMockUser({ isAdmin: true, __id: 'admin1' })));
      mockUserSignal.set(createMockUser({ isAdmin: true, __id: 'admin1' }));
    });

    it('should allow navigation to /admin', async () => {
      await harness.navigateByUrl('/admin');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/admin');
    });

    it('should intercept navigation to /landing and redirect to /home', async () => {
      await harness.navigateByUrl('/landing');
      await harness.fixture.whenStable();
      expect(router.url).toEqual('/home');
    });
  });
});
