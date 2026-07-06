import { render } from '@testing-library/angular';
import { Provider } from '@angular/core';

import { OnboardingComponent } from './onboarding.component';
import { AuthStore } from 'src/app/core/store/auth/auth.store';
import { AuthLoggedInMockDB } from 'src/app/core/store/auth/auth.mock';
import { BATCH_WRITE_SERVICE } from 'src/app/core/store/batch-write.service';
import { BatchWriteMockService } from 'src/app/core/store/batch-write.mock.service';

/** Sets up the testing environment for OnboardingComponent using render. */
async function setup(providers: Provider[] = []) {
  const view = await render(OnboardingComponent, {
    imports: [],
    providers: [
      { provide: AuthStore, useClass: AuthLoggedInMockDB },
      { provide: BATCH_WRITE_SERVICE, useClass: BatchWriteMockService },
      ...providers,
    ],
  });

  return {
    fixture: view.fixture,
  };
}

describe('OnboardingComponent', () => {
  it('should create and render empty container', async () => {
    const { fixture } = await setup();
    expect(fixture.componentInstance).toBeTruthy();
    const container = fixture.nativeElement.querySelector('.onboarding-container');
    expect(container).toBeTruthy();
  });
});
