import { render } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { SurveyFormComponent } from './survey-form.component';
import { DATABASE_SERVICE } from 'src/app/core/firebase/database.service';
import { FirebaseMockService } from 'src/app/core/firebase/firebase.mock.service';
import { BatchWriteMockService } from 'src/app/core/store/batch-write.mock.service';
import { BATCH_WRITE_SERVICE } from 'src/app/core/store/batch-write.service';

/** Sets up the testing environment for SurveyFormComponent using render. */
async function setup() {
  const user = userEvent.setup();
  const checkedSpy = jest.fn();

  const view = await render(SurveyFormComponent, {
    imports: [],
    providers: [
      { provide: DATABASE_SERVICE, useClass: FirebaseMockService },
      { provide: BATCH_WRITE_SERVICE, useClass: BatchWriteMockService },
    ],
    componentInputs: { loading: false },
    on: {},
  });

  return {
    user,
    fixture: view.fixture,
    rerender: () => view.rerender(), // add component inputs if needed
  };
}

describe('SurveyFormComponent', () => {
  it('should create', async () => {
    const { fixture } = await setup();
    expect(fixture.componentInstance).toBeTruthy();
  });
});
