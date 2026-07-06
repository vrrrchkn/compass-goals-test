/** Wait for the specified number of milliseconds (useful for CSS transitions). */
export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Mocks getBoundingClientRect on a native HTML element for JSDOM testing.
 */
export function mockGetBoundingClientRect(
  element: HTMLElement,
  rect: Partial<DOMRect> = {},
): jest.Mock {
  const mockRect = {
    top: 0,
    left: 0,
    width: 0,
    height: 0,
    bottom: 0,
    right: 0,
    x: 0,
    y: 0,
    toJSON: () => '',
    ...rect,
  };
  const mockFn = jest.fn().mockReturnValue(mockRect);
  element.getBoundingClientRect = mockFn;
  return mockFn;
}
