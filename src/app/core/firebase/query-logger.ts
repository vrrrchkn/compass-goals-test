import { isDevMode } from '@angular/core';

// Flip this to `true` when you want to trace query execution!
// This will output rich logs for stream multiplexing and load bucketing.
export const DEBUG_QUERY_SYSTEM = false;

export function queryLog(...args: unknown[]) {
  if (isDevMode() && DEBUG_QUERY_SYSTEM) {
    console.log(...args);
  }
}
