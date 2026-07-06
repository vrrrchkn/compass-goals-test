import { Component, OnInit, ChangeDetectionStrategy, input, output, inject, WritableSignal, Signal, signal, computed, Inject, Injector } from '@angular/core';

@Component({
  selector: 'app-admin-count-pill',
  templateUrl: './admin-count-pill.component.html',
  styleUrl: './admin-count-pill.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
  ],
})
export class AdminCountPillComponent implements OnInit {
  // --------------- INPUTS AND OUTPUTS ------------------

  /** The text label to display on the pill. */
  label = input.required<string>();

  /** The numerical value to display. */
  value = input.required<number>();

  // --------------- LOCAL UI STATE ----------------------

  // --------------- COMPUTED DATA -----------------------

  // --------------- EVENT HANDLING ----------------------

  // --------------- OTHER -------------------------------

  constructor() { }

  // --------------- LOAD AND CLEANUP --------------------

  ngOnInit(): void {
  }
}
