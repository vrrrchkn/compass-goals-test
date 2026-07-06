import { Component, OnInit, WritableSignal, signal } from '@angular/core';
import { DetectRedeploymentService } from './redeployment-warning.service';

@Component({
  selector: 'app-redeployment-warning',
  templateUrl: './redeployment-warning.component.html',
  styleUrl: './redeployment-warning.component.scss',
})
export class RedeploymentWarningComponent implements OnInit {
  // --------------- INPUTS AND OUTPUTS ------------------

  // --------------- LOCAL UI STATE ----------------------

  showRedeploymentWarning: WritableSignal<boolean> = signal(false);

  // --------------- COMPUTED DATA -----------------------

  // --------------- EVENT HANDLING ----------------------

  /** Triggers a refresh. */
  update() {
    this.detectRedeployment.refresh();
  }

  /** Ignores the warning. */
  close() {
    this.showRedeploymentWarning.set(false);
  }

  // --------------- OTHER -------------------------------

  constructor(public detectRedeployment: DetectRedeploymentService) {}

  ngOnInit() {
    this.detectRedeployment.redeployed().subscribe(() => {
      this.showRedeploymentWarning.set(true);
    });
  }
}
