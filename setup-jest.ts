import 'whatwg-fetch';
import { setupZonelessTestEnv } from 'jest-preset-angular/setup-env/zoneless';
import { TestBed } from '@angular/core/testing';
import '@testing-library/jest-dom';

setupZonelessTestEnv();

TestBed.configureTestingModule({
});

// Intercept console.error to suppress JSDOM CSS parsing errors
const originalConsoleError = console.error;
console.error = (...args) => {
  if (args[0] && typeof args[0] === 'object' && args[0].type === 'css parsing') {
    return;
  }
  originalConsoleError(...args);
};