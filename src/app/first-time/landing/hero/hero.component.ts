import { Component, ChangeDetectionStrategy, output, input } from '@angular/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { RotatingQuotesComponent } from '../rotating-quotes/rotating-quotes.component';

@Component({
  selector: 'app-hero',
  templateUrl: './hero.component.html',
  styleUrl: './hero.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RotatingQuotesComponent, MatProgressSpinnerModule],
})
export class HeroComponent {
  readonly sentences = [
    'First generic placeholder quote.',
    'Second generic placeholder quote.',
    'Third generic placeholder quote.',
  ];
  isLoading = input<boolean>(false);
  login = output<void>();
}
