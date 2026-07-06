import { Inject, Injectable, WritableSignal, inject, DestroyRef, computed } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Subject, Observable, merge, forkJoin, of, from, pipe } from 'rxjs';
import { startWith, pairwise, share, tap, pluck, mergeMap, filter, takeUntil, skipUntil, buffer, skip, switchMap, map, take } from 'rxjs/operators';
import { setEntities, setEntity, removeEntities, SelectEntityId } from '@ngrx/signals/entities';
import { EntityLoadQuery, EntityStreamQuery, entityInQueryResults } from '../store/app.store';
import { QueryParams, QueryOptions, AnyEntity } from '../store/app.model';
import { DocumentChange } from '@angular/fire/firestore';
import { DATABASE_SERVICE, DatabaseService } from './database.service';
import { StreamMultiplexer } from './stream-multiplexer';
import { queryLog } from './query-logger';

const selectId: SelectEntityId<AnyEntity> = (entity) => entity.__id;

export interface CachedConnection {
  queryKey: string;
  registeredSet: Set<DestroyRef>;
}


/**
 * CachedListenersService manages database connections and their lifecycles to
 * ensure optimal performance, prevent memory leaks, and solve the N+1 query problem.
 *
 * Responsibilities:
 * 1. **Listener Pooling**: Deduplicates active Firestore snapshot listeners. If multiple
 *    components request a stream for the exact same query, only one actual database
 *    connection is opened.
 * 2. **Reference Counting & Lifecycle Management**: Tracks which components are using
 *    which stream via their Angular `DestroyRef`. When a component is destroyed, its
 *    reference is removed.
 * 3. **Graceful Teardown**: Implements a 5-second grace period before fully closing a
 *    database connection after its last reference drops. This prevents UI flicker and
 *    unnecessary DB reads if the user navigates away and immediately back.
 * 4. **Load Time Tracking (One-shot Loads)**: Tracks `lastLoadTime` for general queries
 *    and precise `entityLoadTime` for optimized batch equality queries. This enables
 *    incremental (delta-only) fetching, drastically reducing bandwidth by only fetching
 *    entities modified since the last load.
 */
@Injectable({
  providedIn: 'root',
})
export class CachedListenersService {
  /** Cached connections by loadKey. */
  private connectionByQueryKey: Record<string, CachedConnection> = {};

  /** Active multiplexers by collection.field */
  private streamMultiplexers = new Map<string, StreamMultiplexer>();

  /** Close connection events. */
  private closeConnection$: Subject<string> = new Subject<string>();


  /** Load state across the app by queryKey. Stores last load time in milliseconds. */
  private lastLoadTime: Record<string, number> = {};

  /** Per-entity load times for optimized equality queries. Key: "collection.field:value" */
  private entityLoadTime: Record<string, number> = {};

  getEntityLoadTime(collection: string, field: string, value: string): number {
    return this.entityLoadTime[`${collection}.${field}:${value}`] || -1;
  }

  setEntityLoadTime(collection: string, field: string, value: string, time: number): void {
    this.entityLoadTime[`${collection}.${field}:${value}`] = time;
  }

  /** Define a unique key for each connection. */
  private getQueryKey(collection: string, queryParams: QueryParams, queryOptions: QueryOptions): string {
    let queryOptionsString = '';
    if (queryOptions) {
      if (queryOptions.orderBy) {
        queryOptionsString = queryOptionsString.concat(`orderBy${queryOptions.orderBy}`);
      }
      if (queryOptions.limit) {
        queryOptionsString = queryOptionsString.concat(`limit${queryOptions.limit}`);
      }
      if (queryOptions.startAt) {
        queryOptionsString = queryOptionsString.concat(`startAt${queryOptions.startAt}`);
      }
      if (queryOptions.startAfter) {
        queryOptionsString = queryOptionsString.concat(`startAfter${queryOptions.startAfter}`);
      }
      if (queryOptions.endAt) {
        queryOptionsString = queryOptionsString.concat(`endAt${queryOptions.endAt}`);
      }
      if (queryOptions.endBefore) {
        queryOptionsString = queryOptionsString.concat(`endBefore${queryOptions.endBefore}`);
      }
    }
    return `${collection}.${queryParams.sort()}.${queryOptionsString}`;
  }

  /**
   * Clear cached connection states and last load times.
   * NOTE: This is strictly intended for resetting state between test cases
   * in unit/integration tests and should not be used in dev/production environments
   * to avoid unexpected stream disconnections.
   */
  clearCache(): void {
    for (const key of Object.keys(this.connectionByQueryKey)) {
      const connection = this.connectionByQueryKey[key];
      if (connection) {
        this.closeConnection$.next(key);
        connection.registeredSet.clear();
      }
    }
    this.connectionByQueryKey = {};

    for (const multiplexer of this.streamMultiplexers.values()) {
      multiplexer.teardownAll();
    }
    this.streamMultiplexers.clear();
    this.lastLoadTime = {};
    this.entityLoadTime = {};
  }

  /** Return whether a stream exists for this query. */
  isStreamForQuery(collection: string, queryParams: QueryParams, queryOptions: QueryOptions): boolean {
    const queryKey = this.getQueryKey(collection, queryParams, queryOptions);
    return !!this.connectionByQueryKey[queryKey];
  }

  /** Return whether a specific ID is currently being streamed by a multiplexer. */
  isIdStreamed(collection: string, field: string, id: string): boolean {
    const multiplexerKey = `${collection}.${field}`;
    const multiplexer = this.streamMultiplexers.get(multiplexerKey);
    return multiplexer ? multiplexer.isIdActive(id) : false;
  }

  /** Get the last load time for a particular query. */
  getLastLoadTime(collection: string, queryParams: QueryParams, queryOptions: QueryOptions): number {
    // If there are queryOptions, we don't support saving load times
    if (queryOptions && Object.keys(queryOptions).length > 0) return -1;

    const queryKey = this.getQueryKey(collection, queryParams, queryOptions);
    return this.lastLoadTime[queryKey] || -1;
  }

  /** Set the last load time for a particular query. */
  setLastLoadTime(collection: string, queryParams: QueryParams, queryOptions: QueryOptions, time: number): void {
    // If there are queryOptions, we don't support saving load times
    if (queryOptions && Object.keys(queryOptions).length > 0) return;

    const queryKey = this.getQueryKey(collection, queryParams, queryOptions);
    this.lastLoadTime[queryKey] = time;
  }

  /** Gets a cached connection if one exists.  */
  private getConnection(collection: string, queryParams: QueryParams, queryOptions: QueryOptions): CachedConnection {
    const queryKey = this.getQueryKey(collection, queryParams, queryOptions);
    return this.connectionByQueryKey[queryKey];
  }

  /**
   * Main function called by the outside.
   */
  public async processStreamQuery<T extends AnyEntity>(
    collection: string,
    store,
    queryParams: QueryParams,
    queryOptions: QueryOptions,
    injector,
    streamQueries?: (entity: T) => EntityStreamQuery<AnyEntity>[],
    options?: {
      loading?: WritableSignal<boolean>,
    },
  ): Promise<CachedConnection> {
    queryLog(`[CachedListenersService] processStreamQuery called for collection: '${collection}', query:`, JSON.stringify(queryParams));
    // console.log("PROCESS QUERY: " + this.getQueryKey(collection, queryParams, queryOptions));

    // Get destroyRef for the component that called processStreamQuery
    // (which will be used to determine when to trigger unsubscribe)
    const destroyRef = injector.get(DestroyRef);

    // get connection and process the immediate query
    let connection = this.getConnection(collection, queryParams, queryOptions);

    if (connection) {
      // if the connection already exists, don't need to create a new connection,
      // but may need to add the DestroyRef if it doesn't already exist
      if (!connection.registeredSet.has(destroyRef)) {
        connection.registeredSet.add(destroyRef);
      }
    } else {
      // if the connection does not exist, create it and initialize the
      // registeredSet to include destroyRef
      // this function also will subscribe and link to the store
      connection = this.createConnection<T>(collection, store, queryParams, queryOptions, destroyRef);
      this.connectionByQueryKey[connection.queryKey] = connection;
    }

    // Unregister from the connection when the component is destroyed
    // Disconnects the "virtual" connection. If this was the only DestroyRef,
    // then actually unsubscribe
    destroyRef.onDestroy(() => {
      // Add a 5-second delay so we don't have to reconnect multiple times
      // if the next view happens to use the same stream
      setTimeout(() => {
        // If the destroyRef is not in the set, it means this connection was already
        // cleared/cleaned up (e.g., via clearCache() in tests), so we bail out.
        if (!connection.registeredSet.has(destroyRef)) {
          return;
        }

        connection.registeredSet.delete(destroyRef);
        if (connection.registeredSet.size === 0) {
          // Verify that this connection is still the active connection in the cache map.
          // This is essential to prevent stale callbacks (e.g. from a previous test case
          // that was cleared via clearCache()) from overwriting a new active connection
          // in the cache or triggering premature disconnections.
          if (this.connectionByQueryKey[connection.queryKey] === connection) {
            this.closeConnection$.next(connection.queryKey);
            this.connectionByQueryKey[connection.queryKey] = undefined;
          }
        }
      }, 5000);
    });

    // For every new entity on the stream, process the nested streamQueries
    if (streamQueries) {
      // get the entities we're streaming as a signal. we do it here rather than
      // using the firestore stream so that we can always get the latest version
      // without needing to multicast the original stream to all future components
      // querying for the stream
      const streamEntities = computed(() => {
        return store.selectEntities(queryParams, queryOptions);
      });

      // convert to an observable, convert to the changes, then subscribe
      // note: we do not need takeUntil for unsubscribing because toObservable will
      // unsubscribe once the injector context (passed in from the component/container) is destroyed
      toObservable(streamEntities, { injector }).pipe(
        // convert to entityMap to more easily compare
        map((entities) => {
          const entityMap = {};
          for (const entity of entities) {
            entityMap[entity.__id] = entity;
          }
          return entityMap;
        }),
        // compare current with prior including the first
        startWith({}),
        pairwise(),
        // get the changedEntities
        map(([prevEntities, currEntities]) => {
          const changedEntities = [];
          for (const key in currEntities) {
            if (!(key in prevEntities)) {
              // the entity was added
              changedEntities.push({
                type: 'added',
                doc: currEntities[key],
              });
            } else if (currEntities[key]['_deleted']) {
              // the entity was removed
              changedEntities.push({
                type: 'removed',
                doc: currEntities[key],
              });
            } else if (currEntities[key]['_updatedAt'] !== prevEntities[key]['_updatedAt']) {
              // the entity was modified
              changedEntities.push({
                type: 'modified',
                doc: currEntities[key],
              });
            }
          }

          return changedEntities;
        }),
        // We don't need the removed ones for nested streamQueries (but I just
        // included it above for debugging purposes so we can see all changes)
        map((changes) => changes.filter((c) => c.type !== 'removed')),
        filter((changes) => changes.length > 0),
      ).subscribe(async (changes) => {
        // create a matrix of queries, each row corresponding to a given entity
        const queriesByEntity = changes.map((change) => streamQueries(change.doc));

        // transpose the matrix so each row corresponds to all queries for the same query type
        const queriesByQueryType = queriesByEntity[0].map((_, colIndex) => queriesByEntity.map((row) => row[colIndex]));

        // Process all query types concurrently
        await Promise.all(queriesByQueryType.map(async (queriesForOneType) => {
          // Seeing if we can optimize by collapsing equality queries into 'in' queries
          const optimizedQueries = EntityStreamQuery.optimize(queriesForOneType);

          // Process queries concurrently using Promise.all
          await Promise.all(optimizedQueries.filter((q) => !!q).map(async (query) => {
            const isSimpleChild = (!query.queryOptions || Object.keys(query.queryOptions).length === 0) &&
              query.queryParams.length === 1 &&
              (query.queryParams[0][1] === '==' || query.queryParams[0][1] === 'in');

            if (isSimpleChild) {
              const childField = query.queryParams[0][0];
              const childOp = query.queryParams[0][1];
              const childVal = query.queryParams[0][2];
              const childIds = childOp === 'in' ? childVal : [childVal];
              queryLog(`[CachedListenersService] Nested query optimized to simple stream query: ${childField} in [${childIds}]`);
              await this.processSimpleStreamQuery(query.collection, childField, childIds, query.store, injector, query.streamQueries, { loading: options?.loading });
            } else {
              queryLog(`[CachedListenersService] Nested query falling back to standard stream query:`, JSON.stringify(query.queryParams));
              await this.processStreamQuery(query.collection, query.store, query.queryParams, query.queryOptions, injector, query.streamQueries, { loading: options?.loading });
            }
          }));
        }));
      });
    } else {
      // We'll turn off the loading indicator the first time there is a query that doesn't have nested queries
      // (ideally we'd want to turn if off after each of the streams have gotten their first entities, but I
      // don't think we can do that easily and this won't be too off)
      options?.loading?.set(false);
    }

    return connection;
  }

  /**
   * Optimized fast-path for simple streaming queries (e.g., `id in [1, 2, 3]`).
   * Instead of managing distinct complex RxJS subscription chains for every component, this delegates
   * ID registration to a centralized `StreamMultiplexer` (per collection/field).
   *
   * It also handles nested `streamQueries` (e.g. streaming a post's author) by listening to changes
   * to the parent entities, diffing them (`pairwise`), and setting up streams for the new children.
   */
  public async processSimpleStreamQuery<T extends AnyEntity>(
    collection: string,
    field: string,
    ids: string[],
    store: any,
    injector: any,
    streamQueries?: (entity: T) => EntityStreamQuery<AnyEntity>[],
    options?: { loading?: WritableSignal<boolean> },
  ): Promise<void> {
    queryLog(`[CachedListenersService] processSimpleStreamQuery called for collection: '${collection}', field: '${field}', ids: [${ids}]`);

    if (!ids || ids.length === 0) {
      options?.loading?.set(false);
      return;
    }

    const destroyRef = injector.get(DestroyRef);
    const multiplexerKey = `${collection}.${field}`;

    let multiplexer = this.streamMultiplexers.get(multiplexerKey);
    if (!multiplexer) {
      multiplexer = new StreamMultiplexer(collection, field, this.db, store);
      this.streamMultiplexers.set(multiplexerKey, multiplexer);
    }
    multiplexer.registerIds(ids, destroyRef);

    if (streamQueries) {
      // 1. We select the entities from the store.
      // Because `app.store.ts` caches identical array references, `filteredSignal` will NOT trigger
      // spurious emissions if the underlying data has not actually changed.
      const filteredSignal = computed(() => {
        return store.selectEntities([[field, 'in', ids]], {});
      });

      // 2. We convert the signal to an observable to perform pairwise diffing.
      // This is necessary because if a parent entity is added or modified, we need to re-evaluate
      // its nested `streamQueries` (e.g., if a post's authorId changes, we must query the new author).
      toObservable(filteredSignal, { injector }).pipe(
        map((entities) => {
          const entityMap = {};
          for (const entity of entities) {
            entityMap[entity.__id] = entity;
          }
          return entityMap;
        }),
        startWith({}),
        pairwise(),
        map(([prevEntities, currEntities]) => {
          // 3. Diff the current entities against the previous entities to determine exactly
          // what was added, removed, or modified. We rely on the `_deleted` flag and `_updatedAt`.
          const changedEntities = [];
          for (const key in currEntities) {
            if (!(key in prevEntities)) {
              changedEntities.push({ type: 'added', doc: currEntities[key] });
            } else if (currEntities[key]['_deleted']) {
              changedEntities.push({ type: 'removed', doc: currEntities[key] });
            } else if (currEntities[key]['_updatedAt'] !== prevEntities[key]['_updatedAt']) {
              changedEntities.push({ type: 'modified', doc: currEntities[key] });
            }
          }
          return changedEntities;
        }),
        map((changes) => changes.filter((c) => c.type !== 'removed')),
        filter((changes) => changes.length > 0),
      ).subscribe(async (changes) => {
        // 4. For every changed entity, evaluate its nested stream queries.
        const queriesByEntity = changes.map((change) => streamQueries(change.doc));
        if (queriesByEntity.length === 0 || queriesByEntity[0].length === 0) return;

        // 5. Transpose the matrix so each row corresponds to all queries of the same query type.
        // This allows us to group and optimize queries (e.g., combining 5 single equality queries into 1 'in' query).
        const queriesByQueryType = queriesByEntity[0].map((_, colIndex) => queriesByEntity.map((row) => row[colIndex]));

        await Promise.all(queriesByQueryType.map(async (queriesForOneType) => {
          const optimizedQueries = EntityStreamQuery.optimize(queriesForOneType);
          await Promise.all(optimizedQueries.filter((q) => !!q).map(async (query) => {
            const isSimpleChild = (!query.queryOptions || Object.keys(query.queryOptions).length === 0) &&
               query.queryParams.length === 1 &&
               (query.queryParams[0][1] === '==' || query.queryParams[0][1] === 'in');

            if (isSimpleChild) {
              const childField = query.queryParams[0][0];
              const childOp = query.queryParams[0][1];
              const childVal = query.queryParams[0][2];
              const childIds = childOp === 'in' ? childVal : [childVal];
              queryLog(`[CachedListenersService] Nested query optimized to simple stream query: ${childField} in [${childIds}]`);
              await this.processSimpleStreamQuery(query.collection, childField, childIds, query.store, injector, query.streamQueries, { loading: options?.loading });
            } else {
              queryLog(`[CachedListenersService] Nested query falling back to standard stream query:`, JSON.stringify(query.queryParams));
              await this.processStreamQuery(query.collection, query.store, query.queryParams, query.queryOptions, injector, query.streamQueries, { loading: options?.loading });
            }
          }));
        }));
      });
    }

    // We'll turn off the loading indicator right away since we don't have a good way
    // to know when all individual streams are initialized yet.
    options?.loading?.set(false);
  }

  private createConnection<T>(collection: string, store: any, queryParams: QueryParams, queryOptions: QueryOptions, destroyRef: DestroyRef): CachedConnection {
    // console.log("CONNECT " + this.getQueryKey(collection, queryParams, queryOptions));

    // ------------ DEFINE OBSERVABLES FOR DISCONNECTING ------------------------------

    const queryKey = this.getQueryKey(collection, queryParams, queryOptions);
    const disconnectObs$ = this.closeConnection$.pipe(
      filter((qk) => qk === queryKey),
      take(1),
      // tap(a => { console.log("DISCONNECT: " + queryKey) }),
      share(),
    );

    // ------------ HANDLE PATCHING TO STORE ------------------------------------------

    // Handle patching to the store
    this.db.streamEntitiesChanges(collection, queryParams, queryOptions).pipe(
      takeUntil(disconnectObs$),
    ).subscribe((fbPayload: Array<{ type: string, docData: AnyEntity }>) => {
      // Handle all the added entities
      const entitiesToAdd = fbPayload
        .filter((dc) => dc.type === 'added' && !dc.docData['_deleted'])
        .map((dc) => dc.docData);

      // Handle all the modified entities
      const entitiesToModify = fbPayload
        .filter((dc) => dc.type === 'modified' && !dc.docData['_deleted'])
        .map((dc) => dc.docData);

      // Handle all the removed entities
      const entitiesToRemove = fbPayload
        .filter((dc) => dc.type === 'modified' && dc.docData['_deleted'])
        .map((dc) => dc.docData['__id']);

      // Handle changes of the 'removed' type. In general, firebase 'removed'
      // could be due to no longer matching the stream query rather than being
      // deleted from the DB. this is why we use soft deletes (set _deleted to true).
      // We could still get 'removed' entries if there are manual deletions in the
      // database or when firestore is syncing updates after temporarily using
      // entities cached to IndexedDB.
      const entitiesToModify2 = fbPayload
        .filter((dc) => dc.type === 'removed' && !entityInQueryResults(dc.docData, queryParams, queryOptions))
        .map((dc) => dc.docData);

      const entitiesToRemove2 = fbPayload
        .filter((dc) => dc.type === 'removed' && entityInQueryResults(dc.docData, queryParams, queryOptions))
        .map((dc) => dc.docData['__id']);

      // Patch all the changes to the store
      store.handleStreamChanges(
        entitiesToAdd,
        [...entitiesToModify, ...entitiesToModify2],
        [...entitiesToRemove, ...entitiesToRemove2],
      );
    });

    return {
      queryKey: this.getQueryKey(collection, queryParams, queryOptions),
      registeredSet: new Set<DestroyRef>([destroyRef]),
    };
  }

  constructor(
    @Inject(DATABASE_SERVICE) private db: DatabaseService,
  ) { }
}
