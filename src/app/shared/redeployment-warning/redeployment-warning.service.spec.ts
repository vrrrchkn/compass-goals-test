import { TestBed } from '@angular/core/testing';
import { config } from 'rxjs';
import { DetectRedeploymentService } from './redeployment-warning.service';

describe('DetectRedeploymentService', () => {
  let service: DetectRedeploymentService;
  let originalFetch: any;
  let fetchSpy: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [DetectRedeploymentService],
    });
    service = TestBed.inject(DetectRedeploymentService);

    // Mock fetch
    originalFetch = window.fetch;
    fetchSpy = jest.fn().mockReturnValue(
      Promise.resolve({
        text: () => Promise.resolve('<script src="main-12345.js"></script>'),
      }),
    );
    window.fetch = fetchSpy as any;
  });

  afterEach(() => {
    window.fetch = originalFetch;
    jest.useRealTimers();
  });

  it('should multicast the interval to multiple subscribers with share()', async () => {
    service.init();

    // The first fetch is triggered immediately due to startWith(0)
    jest.advanceTimersByTime(1);
    // await microtasks to resolve promises
    await Promise.resolve();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockClear();

    // Two different components subscribe to redeployed()
    const sub1 = service.redeployed().subscribe();
    const sub2 = service.redeployed().subscribe();

    // Advance time by 2 minutes to trigger the next interval
    jest.advanceTimersByTime(2 * 60 * 1000);
    await Promise.resolve();

    // Because of `share()`, the interval is multicasted, meaning the underlying
    // `fetch` should only be called ONCE per interval, not twice.
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    sub1.unsubscribe();
    sub2.unsubscribe();
  });

  it('should gracefully handle network errors without killing the polling interval', async () => {
    // Force a network error for the first fetch
    fetchSpy.mockRejectedValueOnce(new Error('Network error'));

    // Start the interval
    service.init();

    // First tick encounters the network error, which is caught and returns null, keeping the interval alive
    jest.advanceTimersByTime(1);
    await Promise.resolve();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockClear();

    // Now restore fetch to working order for the next interval
    fetchSpy.mockReturnValue(
      Promise.resolve({
        text: () => Promise.resolve('<script src="main-12345.js"></script>'),
      }),
    );

    // The interval is still alive! Advance time to the next 2-minute mark
    jest.advanceTimersByTime(2 * 60 * 1000);
    await Promise.resolve();

    // Fetch should be called again, proving the interval survived
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
