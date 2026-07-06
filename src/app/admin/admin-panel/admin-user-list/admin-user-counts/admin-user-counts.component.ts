import { Component, OnInit, ChangeDetectionStrategy, input, output, inject, WritableSignal, Signal, signal, computed, Inject, Injector } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { AdminCountPillComponent } from './admin-count-pill/admin-count-pill.component';

export interface AdminCounts {
  submitInterest: number;
  waiting: number;
  consent: number;
  done: number;
}

@Component({
  selector: 'app-admin-user-counts',
  templateUrl: './admin-user-counts.component.html',
  styleUrl: './admin-user-counts.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatButton, MatIcon, AdminCountPillComponent,
  ],
})
export class AdminUserCountsComponent implements OnInit {
  // --------------- INPUTS AND OUTPUTS ------------------

  /** The counts for each user state. */
  counts = input.required<AdminCounts>();

  /** Emitted when the user clicks the refresh button. */
  refresh = output<void>();

  // --------------- LOCAL UI STATE ----------------------

  // --------------- COMPUTED DATA -----------------------

  // --------------- EVENT HANDLING ----------------------

  // --------------- OTHER -------------------------------

  constructor() { }

  // --------------- LOAD AND CLEANUP --------------------

  ngOnInit(): void {
  }
}
