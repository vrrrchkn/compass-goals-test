import { Component, ChangeDetectionStrategy, input } from '@angular/core';

@Component({
  selector: 'app-waitlist-view',
  templateUrl: './waitlist-view.component.html',
  styleUrl: './waitlist-view.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [],
})
export class WaitlistViewComponent {
  // --------------- INPUTS AND OUTPUTS ------------------
  positionText = input<string | null>(null);
  totalWaiting = input<string | null>(null);
  outreachLeadName = input.required<string>();
  outreachLeadEmail = input.required<string>();

  // --------------- LOCAL UI STATE ----------------------

  // --------------- COMPUTED DATA -----------------------

  // --------------- EVENT HANDLING ----------------------

  // --------------- OTHER -------------------------------

  // --------------- LOAD AND CLEANUP --------------------
}
