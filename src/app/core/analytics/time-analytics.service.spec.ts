import { TestBed } from '@angular/core/testing';
import { Router, NavigationEnd, Event as RouterEvent } from '@angular/router';
import { Subject, of } from 'rxjs';
import { TimeAnalyticsService } from './time-analytics.service';
import { DATABASE_SERVICE } from '../firebase/database.service';
import { LOG_SERVICE } from './log.service';
import { SessionLocalStorageService } from '../local-storage/session-local-storage.service';
import { SessionService } from '../local-storage/session.service';

describe('TimeAnalyticsService', () => {
  let service: TimeAnalyticsService;
  let routerEvents$: Subject<RouterEvent>;

  beforeEach(() => {
    routerEvents$ = new Subject<RouterEvent>();

    const routerMock = {
      events: routerEvents$.asObservable(),
    };

    const dbMock = {
      afUser: jest.fn().mockReturnValue(of(null)),
    };

    const logMock = {
      rawLog: jest.fn(),
      rawLogOnBeaconEvent: jest.fn(),
    };

    const localMock = {
      getItemForSession: jest.fn().mockReturnValue(null),
      getItemForAllSessions: jest.fn().mockReturnValue([]),
      setItemForSession: jest.fn(),
      removeItemForAllSessions: jest.fn(),
      removeItemForSession: jest.fn(),
    };

    const sessionMock = {
      getSessionId: jest.fn().mockReturnValue('test-session-id'),
      getDeviceId: jest.fn().mockReturnValue('test-device-id'),
    };

    TestBed.configureTestingModule({
      providers: [
        TimeAnalyticsService,
        { provide: Router, useValue: routerMock },
        { provide: DATABASE_SERVICE, useValue: dbMock },
        { provide: LOG_SERVICE, useValue: logMock },
        { provide: SessionLocalStorageService, useValue: localMock },
        { provide: SessionService, useValue: sessionMock },
      ],
    });

    // Create the service, which internally triggers the `subscribe()` on `currentRoute$`
    service = TestBed.inject(TimeAnalyticsService);
  });

  it('should eagerly cache the latest route via shareReplay(1) and deliver to delayed subscribers', () => {
    // 1. Emit a navigation event BEFORE any explicit subscriber connects to currentRoute$
    // Because the service internally subscribes to currentRoute$, the source is connected
    const navEvent = new NavigationEnd(1, '/test-route', '/test-route');
    routerEvents$.next(navEvent);

    // 2. Now a delayed subscriber comes in.
    let capturedRoute: string | undefined;

    // Note: currentRoute$ is a private property. We can access it via bracket notation for testing,
    // or test the public behavior. Since we specifically want to verify the RxJS shareReplay caching
    // on `currentRoute$`, we will inspect it directly.
    (service as any).currentRoute$.subscribe((route: string) => {
      capturedRoute = route;
    });

    // 3. Assert that the delayed subscriber immediately receives the previously emitted route
    // without any new events needing to be emitted by the Router.
    expect(capturedRoute).toEqual('/test-route');
  });

  it('should track page interactions and save them to the database on routing', () => {
    let currentTime = 1000;
    const dateSpy = jest.spyOn(Date, 'now').mockImplementation(() => currentTime);

    const logService = TestBed.inject(LOG_SERVICE) as any;

    // Start logging
    service.startTimeLogging();

    // 1. User routes to /home
    currentTime = 1000;
    routerEvents$.next(new NavigationEnd(1, '/home', '/home'));

    // Trigger first document interaction to initialize the active time tracking
    document.dispatchEvent(new Event('click'));

    // 2. User interacts again on /home at T=2000
    currentTime = 2000;
    document.dispatchEvent(new Event('click'));

    // 3. User performs a registered interaction (e.g. click search button) at T=2500
    currentTime = 2500;
    service.trackInteraction('button', 'search-submit', 'query-string');

    // 4. User interacts again on /home at T=3000
    currentTime = 3000;
    document.dispatchEvent(new Event('click'));

    // 5. User routes to /profile at T=4000
    currentTime = 4000;
    routerEvents$.next(new NavigationEnd(2, '/profile', '/profile'));
    document.dispatchEvent(new Event('click'));

    // Assert that the rawLog was called with the log for /home
    expect(logService.rawLog).toHaveBeenCalledTimes(1);
    const savedLog = logService.rawLog.mock.calls[0][0];

    expect(savedLog.route).toEqual('/home');
    expect(savedLog.__sessionId).toEqual('test-session-id');
    expect(savedLog.__deviceId).toEqual('test-device-id');
    expect(savedLog.startTime).toEqual(1000);

    // Total active time should be 2000 ms (from T=1000 to T=3000)
    const activeTime = savedLog.time.find((t: any) => t.type === 'active');
    expect(activeTime).toBeDefined();
    expect(activeTime.total).toEqual(2000);

    // Verify interactions were logged correctly
    expect(savedLog.interactions).toBeDefined();
    expect(savedLog.interactions.length).toEqual(1);
    expect(savedLog.interactions[0]).toEqual({
      0: 2500,
      1: 'button',
      2: 'search-submit',
      3: 'query-string',
    });

    // Cleanup
    dateSpy.mockRestore();
  });
});

