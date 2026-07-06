import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter, withComponentInputBinding, withPreloading, PreloadAllModules } from '@angular/router';
import { routes } from './app.routes';
import { importProvidersFrom } from '@angular/core';
import { provideFirebaseApp, getApp, initializeApp } from '@angular/fire/app';
import { provideFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from '@angular/fire/firestore';
import { provideAuth, getAuth } from '@angular/fire/auth';
import { environment } from '../environments/environment';
import { FirebaseService } from './core/firebase/firebase.service';
import { FirebaseMockService } from './core/firebase/firebase.mock.service';
import { DATABASE_SERVICE } from './core/firebase/database.service';
import { BATCH_WRITE_SERVICE } from './core/store/batch-write.service';
import { BatchWriteMockService } from './core/store/batch-write.mock.service';
import { BatchWriteDBService } from './core/store/batch-write.firebase.service';
import { LogInDevService, LogDBService, LOG_SERVICE } from './core/analytics/log.service';
import { getFunctions, provideFunctions } from '@angular/fire/functions';
import { getPerformance, providePerformance } from '@angular/fire/performance';

const firebaseProviders = !environment.production && environment['mockDB'] ? [] : [
  provideFirebaseApp(() => initializeApp(environment.firebase)),
  provideFirestore(() => {
    return initializeFirestore(getApp(), {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  }),
  ...(environment.production ? [
    provideFirebaseApp(() => initializeApp(environment['firebaseLogs'], 'logs')),
    provideFirestore(() => {
      const firestore = initializeFirestore(getApp('logs'), {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      });
      // connectFirestoreEmulator(firestore, 'localhost', 8080);
      return firestore;
    }),
  ] : []),
  provideAuth(() => getAuth()),
  provideFunctions(() => getFunctions()),
  providePerformance(() => getPerformance()),
];

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withPreloading(PreloadAllModules),
    ),
    ...firebaseProviders,
    {
      provide: LOG_SERVICE,
      useClass: !environment.production ? LogInDevService : LogDBService,
    },
    {
      provide: DATABASE_SERVICE,
      useClass: !environment.production && environment['mockDB'] ? FirebaseMockService : FirebaseService,
    },
    {
      provide: BATCH_WRITE_SERVICE,
      useClass: !environment.production && environment['mockDB'] ? BatchWriteMockService : BatchWriteDBService,
    },
  ],
};
