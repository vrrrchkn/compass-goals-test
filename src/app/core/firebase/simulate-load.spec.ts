import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { withEntitiesAndSelectMethods, withEntitiesAndDBMethods } from '../store/app.store';
import { DATABASE_SERVICE } from './database.service';
import { provideFirebaseMock } from './firebase.mock.service';
import { MOCK_SIMULATION_USERS } from './simulation.mock';
import * as queryLogger from './query-logger';
import { Timestamp } from '@angular/fire/firestore';

export const UserStore = signalStore(
  { providedIn: 'root' },
  withState({}),
  withEntitiesAndDBMethods<any>('users'),
);

describe('Simulation for Load Bucketing Strategy', () => {
  let currentTime = 0;
  let timestampSpy: jest.SpyInstance;

  beforeEach(() => {
    // Spy on Firestore Timestamp.now() to control the time without breaking JS setTimeouts
    timestampSpy = jest.spyOn(Timestamp, 'now').mockImplementation(() => {
      return Timestamp.fromMillis(currentTime);
    });
  });

  afterEach(() => {
    timestampSpy.mockRestore();
  });

  it('runs the load time bucketing simulation', async () => {
    TestBed.configureTestingModule({
      providers: [
        UserStore,
        provideFirebaseMock({ users: MOCK_SIMULATION_USERS }),
      ],
    });

    const userStore = TestBed.inject(UserStore) as any;
    const db = TestBed.inject(DATABASE_SERVICE) as any;

    const logSpy = jest.spyOn(queryLogger, 'queryLog').mockImplementation(() => {});
    const getEntitiesSpy = jest.spyOn(db, 'getEntities');
    const getEntitySpy = jest.spyOn(db, 'getEntity');

    currentTime = 300000; // start exactly at T = 5 minutes (Bucket index 1)

    console.log('\n---> Action: Initial Load of id1, id2 at T=5m');
    await userStore.load([['__id', 'in', ['id1', 'id2']]], {});

    // Expect 2 queries (one for _deleted: false, one for _deleted: true)
    expect(getEntitiesSpy).toHaveBeenCalledTimes(2);
    let callArgs = getEntitiesSpy.mock.calls[0];
    expect(callArgs[1]).toContainEqual(['_deleted', '==', false]);

    currentTime += 2 * 60 * 1000; // T = 7m (Still in the 5m-10m bucket index 1)
    console.log('\n---> Action: Initial Load of id3, id4 at T=7m');
    getEntitiesSpy.mockClear();
    await userStore.load([['__id', 'in', ['id3', 'id4']]], {});
    expect(getEntitiesSpy).toHaveBeenCalledTimes(2);

    // Now id1 and id2 have lastLoadTime = 5m
    // id3 and id4 have lastLoadTime = 7m
    // Both belong to the [5m, 10m) bucket (index 1).

    currentTime += 2 * 60 * 1000; // T = 9m
    console.log('\n---> Action: Load id1, id2, id3, id4 together at T=9m');
    getEntitiesSpy.mockClear();
    await userStore.load([['__id', 'in', ['id1', 'id2', 'id3', 'id4']]], {});

    // Should be batched into exactly ONE group! So 2 queries total.
    expect(getEntitiesSpy).toHaveBeenCalledTimes(2);
    callArgs = getEntitiesSpy.mock.calls[0];
    // We expect the min time among the bucket items to be used (5m)
    const timestampCondition = (callArgs[1] as any[]).find((param: any) => param[0] === '_updatedAt');
    expect(timestampCondition).toBeDefined();
    expect(timestampCondition![2].toMillis()).toEqual(300000); // exactly 5m

    // Now ALL of id1, id2, id3, id4 have lastLoadTime = 9m (which is in the 5m-10m bucket)

    currentTime += 3 * 60 * 1000; // T = 12m (Next bucket index 2)
    console.log('\n---> Action: Initial Load of id5 at T=12m');
    getEntitiesSpy.mockClear();
    getEntitySpy.mockClear();
    await userStore.load([['__id', 'in', ['id5']]], {});
    expect(getEntitiesSpy).toHaveBeenCalledTimes(0);
    expect(getEntitySpy).toHaveBeenCalledTimes(1);

    // Now we load id1, id2, id3, id4 (lastLoadTime=9m, bucket index 1)
    // AND id5 (lastLoadTime=12m, bucket index 2)
    currentTime += 1 * 60 * 1000; // T = 13m
    console.log('\n---> Action: Load all id1..id5 together at T=13m');
    getEntitiesSpy.mockClear();
    await userStore.load([['__id', 'in', ['id1', 'id2', 'id3', 'id4', 'id5']]], {});

    // Check if the spy caught the actual internal library logs properly!
    // The previous test tried to assert against the internal console logs of the test file.
    // Instead, assert on the actual bucketing logs from app.store.ts
    const allLogs = logSpy.mock.calls.map((args) => args.join(' '));
    expect(allLogs.some((log) => log.includes('[Store] Grouped 5 IDs into 2 time bucket(s).'))).toBe(true);

    console.log('\n=== FULL LOAD BUCKETING SIMULATION COMPLETE ===');
  });
});
