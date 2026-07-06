// This file is used when running tests with Jest.

export const environment = {
  production: false,
  mockDB: true,
  cacheMockData: false,
  firebase: {
    apiKey: 'mock-api-key',
  },
  firebaseLogs: {
    apiKey: 'mock-logs-api-key',
  },
};
