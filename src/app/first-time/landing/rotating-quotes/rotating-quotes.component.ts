import { Component, ChangeDetectionStrategy, input, signal, OnInit, OnDestroy } from '@angular/core';

@Component({
  selector: 'app-rotating-quotes',
  templateUrl: './rotating-quotes.component.html',
  styleUrl: './rotating-quotes.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RotatingQuotesComponent implements OnInit, OnDestroy {
  sentences = input.required<string[]>();

  activeSentenceIndex = signal(0);
  animState = signal<'visible' | 'leaving' | 'entering'>('visible');
  private rotationInterval: ReturnType<typeof setInterval> | null = null;

  ngOnInit() {
    this.startSentenceRotation();
  }

  ngOnDestroy() {
    this.stopSentenceRotation();
  }

  private startSentenceRotation() {
    this.rotationInterval = setInterval(() => this.advanceSentence(), 4000);
  }

  private stopSentenceRotation() {
    if (this.rotationInterval) {
      clearInterval(this.rotationInterval);
      this.rotationInterval = null;
    }
  }

  private advanceSentence() {
    this.animState.set('leaving');

    setTimeout(() => {
      this.activeSentenceIndex.update((i) => (i + 1) % this.sentences().length);
      this.animState.set('entering');

      // Double requestAnimationFrame forces the browser to paint the 'entering' state
      // before applying the 'visible' state, ensuring the CSS transition triggers properly
      // instead of being batched and skipped.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          this.animState.set('visible');
        });
      });
    }, 300);
  }
}
