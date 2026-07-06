import { Component, signal } from '@angular/core';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { form, required, FormField } from '@angular/forms/signals';

import { HintVisibilityDirective } from './hint-visibility.directive';

@Component({
  template: `
    <div>
      <input [formField]="testForm.control"
             appHintVisibility
             [hintControl]="testForm.control"
             [hintSiblingControl]="testForm.siblingControl"
             [hintCharThreshold]="threshold"
             [hintDebounceMs]="debounceMs"
             #hint="hintVisibility"
             data-testid="test-input" />
      @if (hint.showHint()) {
        <span data-testid="hint-text">Hint Visible</span>
      }
    </div>
  `,
  imports: [HintVisibilityDirective, FormField],
})
class TestComponent {
  isSiblingRequired = signal(false);

  testForm = form(
    signal({ control: '', siblingControl: '' }),
    (p) => {
      required(p.siblingControl, { when: () => this.isSiblingRequired() });
    },
  );

  threshold = 15;
  debounceMs = 1000;

  constructor() {
    // Sibling control has validator in some tests, we configure it on demand
  }
}

async function setup() {
  const user = userEvent.setup({ delay: null });
  const view = await render(TestComponent);

  return {
    user,
    fixture: view.fixture,
    component: view.fixture.componentInstance,
  };
}

describe('HintVisibilityDirective', () => {
  let component: TestComponent;
  let fixture: any;

  beforeEach(async () => {
    const res = await setup();
    component = res.component;
    fixture = res.fixture;
  });

  it('should not show hint initially', () => {
    expect(screen.queryByTestId('hint-text')).toBeNull();
  });

  it('should show hint after debounce time if threshold is not met', async () => {
    // Set value directly since we are using real timers
    fixture.componentInstance.testForm.control().value.set('aaaa');
    fixture.componentInstance.testForm.control().markAsDirty();
    fixture.detectChanges();

    // Hint should be hidden during debounce
    expect(screen.queryByTestId('hint-text')).not.toBeInTheDocument();

    // Wait for debounce time (1000ms) + buffer
    await new Promise((resolve) => setTimeout(resolve, 1100));
    fixture.detectChanges();

    // Hint should now be visible
    expect(screen.getByTestId('hint-text')).toBeVisible();
  });

  it('should not show hint if threshold is exceeded', async () => {
    // Threshold is 15, let's type 20 chars
    component.testForm.control().value.set('12345678901234567890');
    component.testForm.control().markAsDirty();
    fixture.detectChanges();

    await new Promise((resolve) => setTimeout(resolve, 1100));
    fixture.detectChanges();

    expect(screen.queryByTestId('hint-text')).toBeNull();
  });

  it('should gate hint showing on sibling control validity', async () => {
    // Sibling control has validator and is invalid
    component.isSiblingRequired.set(true);
    component.testForm.siblingControl().value.set('');
    fixture.detectChanges();

    component.testForm.control().value.set('short');
    component.testForm.control().markAsDirty();
    fixture.detectChanges();

    await new Promise((resolve) => setTimeout(resolve, 1100));
    fixture.detectChanges();

    // Should not show since sibling is invalid (required but empty)
    expect(screen.queryByTestId('hint-text')).toBeNull();

    // Make sibling valid
    component.testForm.siblingControl().value.set('valid sibling');
    fixture.detectChanges();

    // Trigger control value change again to restart timer
    component.testForm.control().value.set('short again');
    fixture.detectChanges();

    await new Promise((resolve) => setTimeout(resolve, 1100));
    fixture.detectChanges();

    expect(screen.getByTestId('hint-text')).toBeVisible();
  });

  it('should show hint immediately on blur if control is dirty and has value', () => {
    const inputEl = screen.getByTestId('test-input');

    component.testForm.control().value.set('short');
    component.testForm.control().markAsDirty();
    fixture.detectChanges();

    expect(screen.queryByTestId('hint-text')).toBeNull();

    // Trigger blur event
    inputEl.dispatchEvent(new Event('blur'));
    fixture.detectChanges();

    expect(screen.getByTestId('hint-text')).toBeVisible();
  });

  it('should reset sibling control state on focus if sibling is empty', () => {
    const inputEl = screen.getByTestId('test-input');

    // Make sibling dirty and touched
    component.testForm.siblingControl().value.set('');
    component.testForm.siblingControl().markAsDirty();
    component.testForm.siblingControl().markAsTouched();

    expect(component.testForm.siblingControl().dirty()).toBe(true);
    expect(component.testForm.siblingControl().touched()).toBe(true);

    // Trigger focus event
    inputEl.dispatchEvent(new Event('focus'));
    fixture.detectChanges();

    // Sibling control should be reset to pristine/untouched
    expect(component.testForm.siblingControl().dirty()).toBe(false);
    expect(component.testForm.siblingControl().touched()).toBe(false);
  });
});

