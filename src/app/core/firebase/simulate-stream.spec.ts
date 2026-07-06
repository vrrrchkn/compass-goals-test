import { TestBed } from '@angular/core/testing';
import { DestroyRef, EnvironmentInjector } from '@angular/core';
import { Subject } from 'rxjs';
import { StreamMultiplexer } from './stream-multiplexer';
import { DatabaseService, DATABASE_SERVICE } from './database.service';
import { signalStore, withState } from '@ngrx/signals';
import { withEntitiesAndSelectMethods, withEntitiesAndDBMethods } from '../store/app.store';

import { provideFirebaseMock } from './firebase.mock.service';
import { MOCK_SIMULATION_USERS, MOCK_SIMULATION_USER_CONTEXTS } from './simulation.mock';
import * as queryLogger from './query-logger';

// Define realistic Stores
export const UserStore = signalStore(
  { providedIn: 'root' },
  withState({}),
  withEntitiesAndDBMethods<any>('users'),
);

export const UserContextStore = signalStore(
  { providedIn: 'root' },
  withState({}),
  withEntitiesAndDBMethods<any>('userContexts'),
);

describe('Simulation with Actual Store Syntax', () => {
  it('runs the full stream multiplexer simulation and logs the output', async () => {
    TestBed.configureTestingModule({
      providers: [
        ...provideFirebaseMock({
          users: MOCK_SIMULATION_USERS,
          userContexts: MOCK_SIMULATION_USER_CONTEXTS,
        }),
        UserStore,
        UserContextStore,
      ],
    });

    const userStore = TestBed.inject(UserStore) as any;
    const userContextStore = TestBed.inject(UserContextStore) as any;
    const injector = TestBed.inject(EnvironmentInjector);

    const logSpy = jest.spyOn(queryLogger, 'queryLog').mockImplementation(() => {});
    console.log('=== STARTING REALISTIC STORE SIMULATION ===\n');

    // Create mock injectors and destroy refs for separate components
    const componentA = { onDestroyFns: [] as any[] };
    const mockInjectorA = { get: (token: any, notFound?: any, flags?: any) => token === DestroyRef ? { onDestroy: (cb: any) => componentA.onDestroyFns.push(cb) } : injector.get(token, notFound, flags) };

    const componentB = { onDestroyFns: [] as any[] };
    const mockInjectorB = { get: (token: any, notFound?: any, flags?: any) => token === DestroyRef ? { onDestroy: (cb: any) => componentB.onDestroyFns.push(cb) } : injector.get(token, notFound, flags) };

    const componentC = { onDestroyFns: [] as any[] };
    const mockInjectorC = { get: (token: any, notFound?: any, flags?: any) => token === DestroyRef ? { onDestroy: (cb: any) => componentC.onDestroyFns.push(cb) } : injector.get(token, notFound, flags) };

    // 1. Initial load, component A asks for 5 IDs using the actual stream API
    userStore.stream([['__id', 'in', ['id1', 'id2', 'id3', 'id4', 'id5']]], {}, mockInjectorA);
    await new Promise((r) => setTimeout(r, 50));

    // 2. Component B asks for 3 completely different IDs
    userStore.stream([['__id', 'in', ['id6', 'id7', 'id8']]], {}, mockInjectorB);
    await new Promise((r) => setTimeout(r, 50));

    // 3. Component C asks for 3 IDs (2 overlap with A, 1 new) and has a NESTED stream query
    // Streaming the user's UserContext
    userStore.stream(
      [['__id', 'in', ['id1', 'id2', 'id9']]],
      {},
      mockInjectorC,
      (user: any) => {
        const contextId = `${user.__id}_context`;
        return [{
          collection: 'userContexts',
          store: userContextStore,
          queryParams: [['__id', '==', contextId]],
          queryOptions: {},
        }];
      },
    );
    await new Promise((r) => setTimeout(r, 50));

    // 4. Component A destroys (orphans 3 IDs: id3, id4, id5. id1, id2 stay active for C)
    console.log('\n---> Action: Component A destroys (tears down stream for id1, id2, id3, id4, id5)');
    componentA.onDestroyFns.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 5100));

    // 5. Fire off a bunch of singleton queries to hit the bloat threshold (trigger repacking)
    const singletons = ['id10', 'id11', 'id12', 'id13', 'id14', 'id15', 'id16', 'id17'];
    for (const id of singletons) {
      userStore.stream([['__id', 'in', [id]]], {}, mockInjectorC);
    }
    await new Promise((r) => setTimeout(r, 50));

    // 6. Request a MASSIVE array that has to be chunked (e.g. 35 IDs)
    const hugeArray = Array.from({ length: 35 }, (_, i) => `huge_${i}`);
    userStore.stream([['__id', 'in', hugeArray]], {}, mockInjectorB);
    await new Promise((r) => setTimeout(r, 50));

    // 8. Test quick recreation (Component E requests id100, dies, Component F requests id100 immediately)
    const componentE = { onDestroyFns: [] as any[] };
    const mockInjectorE = { get: (token: any, notFound?: any, flags?: any) => token === DestroyRef ? { onDestroy: (cb: any) => componentE.onDestroyFns.push(cb) } : injector.get(token, notFound, flags) };

    console.log('\n---> Action: Component E mounts, requests id100');
    userStore.stream([['__id', 'in', ['id100']]], {}, mockInjectorE);
    await new Promise((r) => setTimeout(r, 50));

    console.log('\n---> Action: Component E destroys itself');
    componentE.onDestroyFns.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 1000)); // wait 1s (less than 5s)

    const componentF = { onDestroyFns: [] as any[] };
    const mockInjectorF = { get: (token: any, notFound?: any, flags?: any) => token === DestroyRef ? { onDestroy: (cb: any) => componentF.onDestroyFns.push(cb) } : injector.get(token, notFound, flags) };

    console.log('\n---> Action: Component F mounts and requests id100 BEFORE the 5s timeout finishes');
    userStore.stream([['__id', 'in', ['id100']]], {}, mockInjectorF);

    await new Promise((r) => setTimeout(r, 4500)); // Wait out the rest of Component E's 5s timeout

    // Verify key behaviors through logs
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[StreamMultiplexer] Opening 1 new websocket stream(s) for chunks:'));
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[StreamMultiplexer] Tearing down 9 old websocket stream(s).'));
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[StreamMultiplexer] Smart Repack Triggered!'));
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[StreamMultiplexer] Component destroyed 5 seconds ago! Releasing its holds on IDs: [id100]'));

    console.log('\n=== FULL STREAMING SIMULATION COMPLETE ===');
  }, 15000);
});
