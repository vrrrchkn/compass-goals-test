import { Component, ChangeDetectionStrategy, input, signal, output } from '@angular/core';
import { form, required, minLength, FormField, FormRoot } from '@angular/forms/signals';
import { MatFormField, MatLabel, MatHint } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { CdkTextareaAutosize } from '@angular/cdk/text-field';
import { HintVisibilityDirective } from 'src/app/shared/hint-visibility/hint-visibility.directive';
import { SurveyData } from '../early-access.model';

@Component({
  selector: 'app-survey-form',
  templateUrl: './survey-form.component.html',
  styleUrl: './survey-form.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormField,
    FormRoot,
    MatFormField,
    MatLabel,
    MatInput,
    MatHint,
    CdkTextareaAutosize,
    HintVisibilityDirective,
  ],
})
export class SurveyFormComponent {
  // --------------- INPUTS AND OUTPUTS ------------------
  loading = input.required<boolean>();
  submitSurvey = output<SurveyData>();

  // --------------- LOCAL UI STATE ----------------------
  surveyModel = signal<SurveyData>({
    questionOne: '',
    questionTwo: '',
  });

  surveyForm = form(
    this.surveyModel,
    (p) => {
      required(p.questionOne);
      minLength(p.questionOne, 25);
      required(p.questionTwo);
      minLength(p.questionTwo, 50);
    },
    { submission: { action: async () => {
      this.submitSurvey.emit(this.surveyForm().value() as SurveyData);
    } } },
  );

  // --------------- COMPUTED DATA -----------------------
  get questionOne() {
    return this.surveyForm.questionOne;
  }

  get questionTwo() {
    return this.surveyForm.questionTwo;
  }

  // --------------- EVENT HANDLING ----------------------

  // --------------- OTHER -------------------------------

  // --------------- LOAD AND CLEANUP --------------------
}
