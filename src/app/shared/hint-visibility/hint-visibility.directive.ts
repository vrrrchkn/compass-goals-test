import { Directive, DestroyRef, inject, input, signal, OnInit, Injector, Signal } from '@angular/core';
import { toObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { debounceTime } from 'rxjs/operators';
import { Field } from '@angular/forms/signals';

/**
 * Directive that manages when to show a form-field hint based on:
 * - **Inactivity timer**: After the user stops typing for a configurable duration
 *   (default: 3 seconds), the hint appears — but only when the input is under
 *   a character threshold (default: 50). This avoids nagging users who are
 *   actively composing long answers while also making sure to notify those who
 *   haven't reached the limit.
 * - **Blur fallback**: When the user clicks/tabs away from the field, the hint
 *   appears immediately if the field has been interacted with (dirty).
 * - **Cross-field gating**: The timer-based hint only fires when a specified
 *   sibling control is valid, preventing premature hints when the other field
 *   hasn't been filled yet.
 *
 * ## Usage
 * ```html
 * <textarea matInput
 *   appHintVisibility
 *   [hintControl]="surveyForm.questionOne"
 *   [hintSiblingControl]="surveyForm.questionTwo"
 *   #questionOneHint="hintVisibility">
 * </textarea>
 *
 * @if (questionOneHint.showHint()) {
 *   <mat-hint>Your hint text here</mat-hint>
 * }
 * ```
 */
@Directive({
  selector: '[appHintVisibility]',
  exportAs: 'hintVisibility',
  standalone: true,
  host: {
    '(blur)': 'onBlur()',
    '(focus)': 'onFocus()',
  },
})
export class HintVisibilityDirective implements OnInit {
  private destroyRef = inject(DestroyRef);
  private injector = inject(Injector);

  // --------------- INPUTS --------------------------------

  /** The form control attached to this input. */
  hintControl = input.required<Field<string>>();

  /**
   * The sibling form control whose validity gates the timer-based hint.
   * The debounced hint will only appear when this control is valid.
   */
  hintSiblingControl = input<Field<string> | null>(null);

  /**
   * Minimum character count below which the inactivity timer will trigger.
   * Once the user types this many characters, hints only show on blur.
   */
  hintCharThreshold = input<number>(50);

  /** Duration of typing inactivity (in ms) before showing the hint. */
  hintDebounceMs = input<number>(3000);

  // --------------- STATE ---------------------------------

  /** Whether the hint should currently be visible. Read this in the template. */
  showHint = signal(false);

  // --------------- LIFECYCLE -----------------------------

  ngOnInit() {
    const control = this.hintControl();

    toObservable(control().value, { injector: this.injector }).pipe(
      // Wait for the configured period of typing inactivity before the
      // *initial* hint trigger. Once visible, the hint stays visible so the
      // user can track their character count in real-time as they type.
      debounceTime(this.hintDebounceMs()),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((val: string | null) => {
      const length = (val || '').length;

      // If the field has been cleared, hide the hint — there's nothing
      // useful to show and this prevents a stale hint from persisting
      // after the user types and deletes.
      if (length === 0) {
        this.showHint.set(false);
        return;
      }

      if (this.showHint()) return;

      const sibling = this.hintSiblingControl();

      // Show the hint on a delay only when ALL of the following are true:
      //   1. The user has actually typed something (dirty).
      //   2. They haven't yet reached the character threshold.
      //   3. The sibling control (if provided) is already valid.
      // If the threshold is met, the hint will only appear on blur instead.
      const siblingValid = sibling ? sibling().valid() : true;
      if (control().dirty() && length < this.hintCharThreshold() && siblingValid) {
        this.showHint.set(true);
      }
    });
  }

  // --------------- HOST EVENT HANDLERS -------------------

  /** Show hint immediately when the user leaves the field, if they've typed. */
  onBlur() {
    const control = this.hintControl();
    // Only show on blur if there's actual content — if the user typed
    // and then deleted everything, we don't want to latch showHint to
    // true since there's nothing useful to hint about.
    if (control().dirty() && control().value()) {
      this.showHint.set(true);
    }
  }

  /**
   * When the user returns to this field, reset the sibling's form state
   * if it hasn't been filled yet. This prevents the sibling from appearing
   * "dirty" prematurely when the user backtracks to an earlier question.
   */
  onFocus() {
    const sibling = this.hintSiblingControl();
    if (sibling && !sibling().value()) {
      sibling().reset();
    }
  }
}
