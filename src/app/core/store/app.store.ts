import { WritableSignal, inject } from '@angular/core';
import { Timestamp, writeBatch } from '@angular/fire/firestore';
import { patchState, signalStoreFeature, withMethods } from '@ngrx/signals';
import { removeEntities, removeEntity, setEntities, setEntity, updateEntity, withEntities, setAllEntities } from '@ngrx/signals/entities';
import { SelectEntityId } from '@ngrx/signals/entities';
import { CachedListenersService } from '../firebase/cached-listeners.service';
import { queryLog } from '../firebase/query-logger';
import { DATABASE_SERVICE, DatabaseService } from '../firebase/database.service';
import { AnyEntity, QueryOptions, QueryParams } from './app.model';
import { MatSnackBar, MatSnackBarConfig } from '@angular/material/snack-bar';
import { WriteBatchI } from './batch-write.service';
import { environment } from '../../../environments/environment';

const selectId: SelectEntityId<AnyEntity> = (entity) => entity.__id;

export function openSnackBarWithUndoOption(
  snackBar: MatSnackBar,
  snackBarConfig: {
    successMessage: string,
    failureMessage: string,
    undoOnAction?: boolean,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    config?: MatSnackBarConfig<any>,
  },
  revertFns: Array<() => void>,
  dbRevertFns: Array<() => void>,
  revertBatch?: WriteBatchI,
) {
  const snackBarRef = snackBar.open(
    snackBarConfig.successMessage,
    snackBarConfig.undoOnAction ? 'Undo' : '',
    snackBarConfig.config,
  );
  // if there is an undo option for the snackbar, then we should
  // revert both local and database changes if the undo was clicked
  if (snackBarConfig.undoOnAction) {
    snackBarRef.onAction().subscribe(async () => {
      try {
        // first try to undo changes on the database
        // dbRevertFns will directly remove from DB if not in the batch setting.
        // if it is a batch setting, it will do revertBatch.set to prepare
        // revertBatch for a commit
        await Promise.all(dbRevertFns.map((dbRevertFn) => dbRevertFn()));
        if (revertBatch) {
          await revertBatch.commit();
        }
        // if successful, then undo changes locally too
        revertFns.forEach((revertFn) => revertFn());
      } catch (e) {
        console.error(e);
        snackBar.open('Failed to undo', '', {
          duration: 3000,
        });
      }
    });
  }
}

export function withEntitiesAndSelectMethods<S extends AnyEntity>() {
  return signalStoreFeature(
    withEntities<S>(),
    withMethods((store) => {
      const queryCache = new Map<string, S[]>();
      return {
        handleStreamChanges(entitiesToAdd: S[], entitiesToModify: S[], entitiesToRemove: string[]) {
          patchState(store, setEntities(entitiesToAdd, { selectId }));
          patchState(store, setEntities(entitiesToModify, { selectId }));
          patchState(store, removeEntities(entitiesToRemove));
        },
        selectEntity(id: string): S {
          const result = store.entityMap()[id];

          if (result && !result['_deleted']) {
            return result;
          } else {
            return null;
          }
        },
        selectFirst(queryParams: QueryParams, queryOptions: QueryOptions): S {
          // Note: selectEntities already filters out _deleted
          const entities = selectEntities<S>(store.entityMap(), queryParams, queryOptions);
          if (entities && entities.length > 0) {
            return entities[0];
          } else {
            return null;
          }
        },
        selectEntities(queryParams: QueryParams, queryOptions: QueryOptions): S[] {
          // Note: The global standalone selectEntities function already filters out entities with _deleted: true
          const result = selectEntities<S>(store.entityMap(), queryParams, queryOptions);
          const key = JSON.stringify({ queryParams, queryOptions });

          // CRITICAL: Angular's computed() signals rely on strict referential equality (===).
          // Because Object.values().filter() creates a brand new array reference every time it is called,
          // any computed signal that calls selectEntities() would trigger an update even if the contents
          // of the array are identical. This led to infinite loops and massive memory leaks in nested streams.
          // By memoizing the array reference here, we ensure that if the query results are strictly identical
          // (same length, same entity references in the exact same order), we return the exact same array reference.
          const lastResult = queryCache.get(key);
          if (lastResult && lastResult.length === result.length && lastResult.every((v, i) => v === result[i])) {
            return lastResult;
          }

          queryCache.set(key, result);

          // Simple bounded LRU cache (max 50 unique queries per store) to prevent memory ballooning
          if (queryCache.size > 50) {
            const firstKey = queryCache.keys().next().value;
            if (firstKey) queryCache.delete(firstKey);
          }
          return result;
        },
      };
    }),
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeMockDBData(data: any): string {
  return JSON.stringify(data, (key, value) => {
    if (value && typeof value === 'object' && 'seconds' in value && 'nanoseconds' in value) {
      return { __type: 'Timestamp', seconds: value.seconds, nanoseconds: value.nanoseconds };
    }
    return value;
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function deserializeMockDBData(jsonString: string): any {
  return JSON.parse(jsonString, (key, value) => {
    if (value && typeof value === 'object' && value.__type === 'Timestamp') {
      return new Timestamp(value.seconds, value.nanoseconds);
    }
    return value;
  });
}

export function withEntitiesForMockDB<S extends AnyEntity>(collectionName: string) {
  return signalStoreFeature(
    withEntitiesAndSelectMethods<S>(),
    withMethods((store) => ({
      init(entities: S[]) {
        const saved = environment.cacheMockData ? localStorage.getItem(`mockDB_${collectionName}`) : null;
        if (saved) {
          patchState(store, setAllEntities<S>(deserializeMockDBData(saved), { selectId }));
        } else {
          patchState(store, setAllEntities<S>(entities, { selectId }));
        }

        // Listen for changes from other tabs to keep mockDB in sync
        window.addEventListener('storage', (event) => {
          if (event.key === `mockDB_${collectionName}` && event.newValue) {
            patchState(store, setAllEntities<S>(deserializeMockDBData(event.newValue), { selectId }));
          }
        });
      },
      add(entity: S) {
        patchState(store, setEntity<S>(entity, { selectId }));
        if (environment.cacheMockData) {
          localStorage.setItem(`mockDB_${collectionName}`, serializeMockDBData(Object.values(store.entityMap())));
        }
      },
      update(id: string, changes: Partial<S>) {
        patchState(store, updateEntity({ id, changes }, { selectId }));
        if (environment.cacheMockData) {
          localStorage.setItem(`mockDB_${collectionName}`, serializeMockDBData(Object.values(store.entityMap())));
        }
      },
    })),
  );
}


export function withEntitiesAndDBMethods<S extends AnyEntity>(collectionName: string) {
  return signalStoreFeature(
    withEntitiesAndSelectMethods<S>(),
    withMethods((store, cachedLoads = inject(CachedListenersService), db = inject(DATABASE_SERVICE), snackBar = inject(MatSnackBar)) => ({
      init(entities: S[]) {
        patchState(store, setAllEntities<S>(entities, { selectId }));
      },
      // streaming tries to reduce redundant loads through the following:
      // - caching listeners and reusing them with a 5-second delay after moving to a new container before unsubscribing
      // additionally, it has the following constraints:
      // - nested loadQueries are only loaded, not streamed, to prevent huge numbers of listeners.
      // - nested loadQueries can only be made based on the id of retrieved entities to ensure we only need to replay loads/adds
      // - containers pass in an id for loads, then onDestroy, they call cachedListeners.disconnect(id)
      async stream(
        queryParams: QueryParams,
        queryOptions: QueryOptions,
        injector,
        streamQueries?: (entity: S) => EntityStreamQuery<AnyEntity>[],
        options?: {
          loading?: WritableSignal<boolean>, // set to true on start, set to false once all are complete
        },
      ) {
        try {
          // start loading icon if available
          options?.loading?.set(true);

          const isSimpleEqualityQuery = (!queryOptions || Object.keys(queryOptions).length === 0) &&
            queryParams.length === 1 &&
            (queryParams[0][1] === '==' || queryParams[0][1] === 'in');

          if (isSimpleEqualityQuery) {
            const field = queryParams[0][0];
            const ids = queryParams[0][1] === 'in' ? queryParams[0][2] : [queryParams[0][2]];
            await cachedLoads.processSimpleStreamQuery(collectionName, field, ids, store, injector, streamQueries, options);
          } else {
            await cachedLoads.processStreamQuery(collectionName, store, queryParams, queryOptions, injector, streamQueries, options);
          }
        } catch (e) {
          console.error(e);

          // stop loading icon. when no error, loading icon is stopped
          // upon the initial payload coming through the stream and the
          // loadQueries being processed
          options?.loading?.set(false);
          throw e;
        }
      },
      // loading tries to reduce redundant loads through the following:
      // - below only applies when there are no queryOptions
      // - only loads (not deleted) entities since the last time this query was made and when there is not already an active stream for that
      // - delete entities since the last load where _deleted is true and when there is not already an active stream for that (which would handle deletions too)
      // - to calculate loadQueries, use the entities within the store (to get both the deltas and the things already loaded)
      async load(
        queryParams: QueryParams,
        queryOptions: QueryOptions,
        loadQueries?: (entity: S) => EntityLoadQuery<AnyEntity>[],
        options?: {
          loading?: WritableSignal<boolean>,
        },
      ) {
        try {
          // start loading icon if available
          options?.loading?.set(true);

          const isBatchableEqualityOrIn =
            (!queryOptions || Object.keys(queryOptions).length === 0) &&
            queryParams.length === 1 &&
            (queryParams[0][1] === '==' || queryParams[0][1] === 'in');

          if (!isBatchableEqualityOrIn) {
            // ---------------------------------------------------------
            // LEGACY PATH: Non-equality queries use full query-string tracking
            // ---------------------------------------------------------
            // only load if there is not already a listener for the same query
            if (!cachedLoads.isStreamForQuery(collectionName, queryParams, queryOptions)) {
              // get the last load time and next load time
              const lastLoadTime = cachedLoads.getLastLoadTime(collectionName, queryParams, queryOptions);
              const newLoadTime = Timestamp.now().toMillis();

              // load entities since last load that are not deleted
              // note that we always load all entities if there exist queryOptions since adding
              // the _updatedAt filter will change queries with limit
              let queryParamsWithTime;
              if (lastLoadTime === -1 || (queryOptions && Object.keys(queryOptions).length > 0)) {
                queryParamsWithTime = [...queryParams, ['_deleted', '==', false]];
              } else {
                queryParamsWithTime = [
                  ...queryParams,
                  ['_updatedAt', '>', Timestamp.fromMillis(lastLoadTime)],
                  ['_deleted', '==', false],
                ];
              }

              // get entities that have been added or updated since last load
              const entitiesDelta: S[] = await db.getEntities(
                collectionName,
                queryParamsWithTime,
                queryOptions,
              );
              patchState(store, setEntities<S>(entitiesDelta, { selectId }));

              // delete any new deleted entities
              if (lastLoadTime === -1 || (queryOptions && Object.keys(queryOptions).length > 0)) {
                const entitiesDeletedDelta: S[] = await db.getEntities(
                  collectionName,
                  [...queryParams, ['_deleted', '==', true]],
                  queryOptions,
                );
                patchState(store, removeEntities(
                  entitiesDeletedDelta.map((e) => e.__id),
                ));
              } else {
                const entitiesDeletedDelta: S[] = await db.getEntities(
                  collectionName,
                  [...queryParams,
                    ['_updatedAt', '>', Timestamp.fromMillis(lastLoadTime)],
                    ['_deleted', '==', true]],
                  queryOptions,
                );
                patchState(store, removeEntities(
                  entitiesDeletedDelta.map((e) => e.__id),
                ));
              }

              // save a new lastLoadTime for this query
              cachedLoads.setLastLoadTime(collectionName, queryParams, queryOptions, newLoadTime);
            }
          } else {
            // ---------------------------------------------------------
            // OPTIMIZED PATH: Per-entity tracking for == and in queries
            // ---------------------------------------------------------
            const field = queryParams[0][0] as string;
            const operator = queryParams[0][1];
            const rawValues = operator === '==' ? [queryParams[0][2] as string] : queryParams[0][2] as string[];

            // 1. Remove IDs already covered by active streams
            const valuesToLoad = rawValues.filter((v) => {
              // Check if it's covered by a multiplexer stream
              if (cachedLoads.isIdStreamed(collectionName, field, v)) return false;
              return true;
            });

            if (valuesToLoad.length > 0) {
              const newLoadTime = Timestamp.now().toMillis();

              if (field === '__id' && valuesToLoad.length === 1) {
                const idToFetch = valuesToLoad[0];
                queryLog(`[Store] Optimized Load Triggered for collection '${collectionName}', fetching single ID using getDoc.`);

                const entity = await db.getEntity<S>(collectionName, idToFetch);

                if (entity) {
                  if (entity._deleted) {
                    patchState(store, removeEntities([idToFetch]));
                  } else {
                    patchState(store, setEntities<S>([entity], { selectId }));
                  }
                } else {
                  patchState(store, removeEntities([idToFetch]));
                }

                cachedLoads.setEntityLoadTime(collectionName, field, idToFetch, newLoadTime);
              } else {
                // 2. Group values by their entityLoadTime (Time Bucketing Strategy)
                // To prevent the N+1 problem of issuing dozens of queries for items with slightly
              // different load times, we group loaded items into 5-minute buckets.
              // Unloaded items (-1) are strictly kept in their own bucket to prevent over-fetching.
                const BUCKET_MS = 5 * 60 * 1000;

                // Map bucket index to the exact minimum time in that bucket and its values
                const groupsByBucket: Map<number, { minTime: number, values: string[] }> = new Map();

                queryLog(`[Store] Optimized Load Triggered for collection '${collectionName}', tracking ${valuesToLoad.length} IDs.`);

                valuesToLoad.forEach((val) => {
                  const time = cachedLoads.getEntityLoadTime(collectionName, field, val);
                  const bucketIndex = time === -1 ? -1 : Math.floor(time / BUCKET_MS);

                  if (!groupsByBucket.has(bucketIndex)) {
                    groupsByBucket.set(bucketIndex, { minTime: time, values: [] });
                  }

                  const group = groupsByBucket.get(bucketIndex)!;
                  // Track the earliest load time in this bucket
                  if (time !== -1 && time < group.minTime) {
                    group.minTime = time;
                  }
                  group.values.push(val);
                });

                // 3. For each group, execute DB fetches
                queryLog(`[Store] Grouped ${valuesToLoad.length} IDs into ${groupsByBucket.size} time bucket(s).`);
                await Promise.all(Array.from(groupsByBucket.entries()).map(async ([bucketIndex, group]) => {
                  const lastTime = group.minTime;
                  const groupValues = group.values;
                  queryLog(`[Store] Bucket ${bucketIndex === -1 ? '(-1: Never Loaded)' : bucketIndex} (minTime: ${lastTime === -1 ? 'Never' : new Date(lastTime).toISOString()}) fetching ${groupValues.length} IDs.`);
                  // Chunk into 30s
                  for (let i = 0; i < groupValues.length; i += 30) {
                    const chunk = groupValues.slice(i, i + 30);
                    const batchedParams: QueryParams = [[field, 'in', chunk]];
                    queryLog(`[Store] -> Fetching chunk of ${chunk.length} IDs...`);

                    // Fetch changed entities
                    let queryParamsWithTime: QueryParams;
                    if (lastTime === -1) {
                      queryParamsWithTime = [...batchedParams, ['_deleted', '==', false]];
                    } else {
                      queryParamsWithTime = [
                        ...batchedParams,
                        ['_updatedAt', '>', Timestamp.fromMillis(lastTime)],
                        ['_deleted', '==', false],
                      ];
                    }
                    const entitiesDelta: S[] = await db.getEntities(collectionName, queryParamsWithTime, {});
                    if (entitiesDelta.length > 0) {
                      queryLog(`[Store] -> Loaded ${entitiesDelta.length} updated/new entities from chunk.`);
                    }
                    patchState(store, setEntities<S>(entitiesDelta, { selectId }));

                    // Fetch soft-deleted entities
                    let deletedParamsWithTime: QueryParams;
                    if (lastTime === -1) {
                      deletedParamsWithTime = [...batchedParams, ['_deleted', '==', true]];
                    } else {
                      deletedParamsWithTime = [
                        ...batchedParams,
                        ['_updatedAt', '>', Timestamp.fromMillis(lastTime)],
                        ['_deleted', '==', true],
                      ];
                    }
                    const entitiesDeletedDelta: S[] = await db.getEntities(collectionName, deletedParamsWithTime, {});
                    if (entitiesDeletedDelta.length > 0) {
                      queryLog(`[Store] -> Removed ${entitiesDeletedDelta.length} soft-deleted entities from chunk.`);
                    }
                    patchState(store, removeEntities(entitiesDeletedDelta.map(selectId) as string[]));
                  }
                }));

                // 4. Update entityLoadTime for all fetched values to the unified newLoadTime
                valuesToLoad.forEach((val) => cachedLoads.setEntityLoadTime(collectionName, field, val, newLoadTime));
              }
            }
          }

          if (loadQueries) {
            // retrieve entities from store for loading queries
            // note we cannot simply use entities from load since it may not be all entities (only those for which updatedAt > lastLoadTime)
            const allQueriedEntities = store.selectEntities(queryParams, queryOptions);
            await processLoadQueries<S>(allQueriedEntities, loadQueries);
          }
        } catch (e) {
          console.error(e);
          throw e;
        } finally {
          // stop loading icon
          options?.loading?.set(false);
        }
      },
      async count(
        queryParams: QueryParams,
        queryOptions: QueryOptions,
        options?: {
          loading?: WritableSignal<boolean>,
        },
      ): Promise<number> {
        try {
          // start loading icon if available
          options?.loading?.set(true);

          const queryParamsNotDeleted: QueryParams = [...queryParams, ['_deleted', '==', false]];
          return await db.count(collectionName, queryParamsNotDeleted, queryOptions);
        } catch (e) {
          console.error(e);
          throw e;
        } finally {
          // stop loading icon
          options?.loading?.set(false);
        }
      },
      async aggregate<T extends { [k: string]: number }>(
        queryParams: QueryParams,
        queryOptions: QueryOptions,
        aggregateParams: { [K in keyof T]: [string] | [string, string] },
        options?: {
          loading?: WritableSignal<boolean>,
        },
      ): Promise<{ [K in keyof T]: number }> {
        try {
          // start loading icon if available
          options?.loading?.set(true);

          const queryParamsNotDeleted: QueryParams = [...queryParams, ['_deleted', '==', false]];
          return await db.aggregate<T>(
            collectionName, queryParamsNotDeleted, queryOptions, aggregateParams,
          );
        } catch (e) {
          console.error(e);
          throw e;
        } finally {
          // stop loading icon
          options?.loading?.set(false);
        }
      },
      async increment(id: string, field: string, delta: number, options?: {
        loading?: WritableSignal<boolean>,
        optimistic?: boolean
      }) {
        // get current value
        const currEntityValue = store.entityMap()[id];
        const changes = {};
        changes[field] = (currEntityValue[field] || 0) + delta;
        changes['_updatedAt'] = Timestamp.now();

        if (options?.optimistic) {
          try {
            // optimistically set then query backend
            patchState(store, updateEntity({
              id,
              changes: Object.assign({}, changes, {
                _updatedAt: Timestamp.now(),
              }) as Partial<NoInfer<S>>,
            }, { selectId }));
            await db.incrementEntityField(collectionName, id, field, delta);
          } catch (e) {
            // undo ngrx store value
            if (currEntityValue) {
              patchState(store, setEntity<S>(currEntityValue, { selectId }));
            } else {
              patchState(store, removeEntity(id));
            }
            console.error(e);
            throw e;
          }
        } else {
          try {
            // start loading icon
            options?.loading?.set(true);

            // update entity
            await db.incrementEntityField(collectionName, id, field, delta);
            patchState(store, updateEntity({
              id,
              changes: Object.assign({}, changes, {
                _updatedAt: Timestamp.now(),
              }) as Partial<NoInfer<S>>,
            }, { selectId }));
          } catch (e) {
            console.error(e);
            throw e;
          } finally {
            // stop loading icon
            options?.loading?.set(false);
          }
        }
      },
      async add(
        entityOpId: S | Omit<S, '__id'>,
        options?: {
          optimistic?: boolean,
          loading?: WritableSignal<boolean>,
          snackBarConfig?: {
            successMessage: string,
            failureMessage: string,
            undoOnAction?: boolean,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            config?: MatSnackBarConfig<any>,
          },
          batchConfig?: {
            batch: WriteBatchI,
            revertBatch: WriteBatchI,
            patchFns: Array<() => void>,
            revertFns: Array<() => void>,
            dbRevertFns: Array<() => void>,
            optimistic?: boolean,
          }
        },
      ) {
        // Create an __id if one was not provided
        const entity: S = Object.assign({}, entityOpId, {
          __id: entityOpId['__id'] || db.createId(),
        }) as S;

        // Function for setting the entity locally
        const patchFn = () => {
          patchState(store, setEntity<S>(
            Object.assign({}, entity, {
              _updatedAt: Timestamp.now(),
              _createdAt: Timestamp.now(),
              _deleted: false,
            }),
            { selectId },
          ));
        };

        // Function for reverting changes for optimistic adds
        const currEntityValue = store.entityMap()[entity.__id];
        const revertFn = () => {
          if (currEntityValue) {
            patchState(store, setEntity<S>(currEntityValue, { selectId }));
          } else {
            patchState(store, removeEntity(entity.__id));
          }
        };

        // Function for reverting changes to the DB when 'Undo' is clicked in the snackbar
        const dbRevertFn = async () => {
          try {
            if (currEntityValue) {
              await db.addEntity(collectionName, currEntityValue, options?.batchConfig?.revertBatch);
            } else {
              await db.removeEntity(collectionName, entity.__id, options?.batchConfig?.revertBatch);
            }
          } catch (e) {
            console.error(e);
            throw e;
          }
        };

        // Add the patchFn, revertFn, dbRevertFn if this is a batch write
        options?.batchConfig?.patchFns?.push(patchFn);
        options?.batchConfig?.revertFns?.push(revertFn);
        options?.batchConfig?.dbRevertFns?.push(dbRevertFn);


        // optimistically set locally, then in backend and revert if needed
        if (options?.optimistic || options?.batchConfig?.optimistic) {
          patchFn();
          try {
            await db.addEntity(collectionName, entity, options?.batchConfig?.batch);
            // it will only go into here when not in a batch setting
            // since there is no snackBarConfig in the a batch seting
            if (options?.snackBarConfig) {
              openSnackBarWithUndoOption(snackBar, options.snackBarConfig, [revertFn], [dbRevertFn]);
            }
          } catch (e) {
            // will only get here when it's not a batch
            revertFn();
            console.error(e);
            if (options?.snackBarConfig) {
              snackBar.open(
                options.snackBarConfig.failureMessage,
                '',
                options.snackBarConfig.config,
              );
            }
            throw e;
          }
        // set in backend and then locally if successful
        } else {
          // start loading icon
          options?.loading?.set(true);
          try {
            await db.addEntity(collectionName, entity, options?.batchConfig?.batch);
            // only patch if not using batch writes since if we're using
            // batch writes, we should be patching after the batch write
            // is successful
            if (!options?.batchConfig?.batch) {
              patchFn();
              if (options?.snackBarConfig) {
                openSnackBarWithUndoOption(snackBar, options.snackBarConfig, [revertFn], [dbRevertFn]);
              }
            }
          } catch (e) {
            console.error(e);
            // will only get here when it's not a batch
            if (options?.snackBarConfig) {
              snackBar.open(
                options.snackBarConfig.failureMessage,
                '',
                options.snackBarConfig.config,
              );
            }
            throw e;
          } finally {
            // stop loading icon
            options?.loading?.set(false);
          }
        }
      },
      async update(
        id: string,
        changes: Partial<S>,
        options?: {
          optimistic?: boolean,
          loading?: WritableSignal<boolean>,
          snackBarConfig?: {
            successMessage: string,
            failureMessage: string,
            undoOnAction?: boolean,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            config?: MatSnackBarConfig<any>,
          },
          batchConfig?: {
            batch: WriteBatchI,
            revertBatch: WriteBatchI,
            patchFns?: Array<() => void>,
            revertFns: Array<() => void>,
            dbRevertFns: Array<() => void>,
            optimistic?: boolean,
          }
        },
      ) {
        // Function for updating the entity locally
        const patchFn = () => {
          patchState(store, updateEntity({
            id,
            changes: Object.assign({}, changes, {
              _updatedAt: Timestamp.now(),
            }) as Partial<NoInfer<S>>,
          }, { selectId }));
        };

        // Function for reverting changes for optimistic updates
        const currEntityValue = store.entityMap()[id];
        const revertFn = () => {
          if (currEntityValue) {
            patchState(store, setEntity<S>(currEntityValue, { selectId }));
          } else {
            patchState(store, removeEntity(id));
          }
        };

        // Function for reverting changes to the DB when 'Undo' is clicked in the snackbar
        const dbRevertFn = async () => {
          try {
            if (currEntityValue) {
              await db.addEntity(collectionName, currEntityValue, options?.batchConfig?.revertBatch);
            } else {
              await db.removeEntity(collectionName, id, options?.batchConfig?.revertBatch);
            }
          } catch (e) {
            console.error(e);
            throw e;
          }
        };

        // Add the patchFn, revertFn, dbRevertFn if this is a batch write
        options?.batchConfig?.patchFns?.push(patchFn);
        options?.batchConfig?.revertFns?.push(revertFn);
        options?.batchConfig?.dbRevertFns?.push(dbRevertFn);

        // optimistically update locally, then in backend and revert if needed
        if (options?.optimistic || options?.batchConfig?.optimistic) {
          patchFn();
          try {
            await db.updateEntity(collectionName, id, changes, options?.batchConfig?.batch);
            // it will only go into here when not in a batch setting
            // since there is no snackBarConfig in the a batch seting
            if (options?.snackBarConfig) {
              openSnackBarWithUndoOption(snackBar, options.snackBarConfig, [revertFn], [dbRevertFn]);
            }
          } catch (e) {
            // will only get here when it's not a batch
            revertFn();
            console.error(e);
            if (options?.snackBarConfig) {
              snackBar.open(
                options.snackBarConfig.failureMessage,
                '',
                options.snackBarConfig.config,
              );
            }
            throw e;
          }
        // update in backend and then locally if successful
        } else {
          // start loading icon
          options?.loading?.set(true);
          try {
            await db.updateEntity(collectionName, id, changes, options?.batchConfig?.batch);
            // only patch if not using batch writes since if we're using
            // batch writes, we should be patching after the batch write
            // is successful
            if (!options?.batchConfig?.batch) {
              patchFn();
              if (options?.snackBarConfig) {
                openSnackBarWithUndoOption(snackBar, options.snackBarConfig, [revertFn], [dbRevertFn]);
              }
            }
          } catch (e) {
            console.error(e);
            // will only get here when it's not a batch
            if (options?.snackBarConfig) {
              snackBar.open(
                options.snackBarConfig.failureMessage,
                '',
                options.snackBarConfig.config,
              );
            }
            throw e;
          } finally {
            // stop loading icon
            options?.loading?.set(false);
          }
        }
      },
      async remove(
        id: string,
        options?: {
          optimistic?: boolean,
          loading?: WritableSignal<boolean>,
          snackBarConfig?: {
            successMessage: string,
            failureMessage: string,
            undoOnAction?: boolean,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            config?: MatSnackBarConfig<any>,
          },
          batchConfig?: {
            batch: WriteBatchI,
            revertBatch: WriteBatchI,
            patchFns?: Array<() => void>,
            revertFns: Array<() => void>,
            dbRevertFns: Array<() => void>,
            optimistic?: boolean,
          }
        },
      ) {
        // Function for updating the entity locally
        const patchFn = () => {
          patchState(store, removeEntity(id));
        };

        // Function for reverting changes for optimistic deletes
        const currEntityValue = store.entityMap()[id];
        const revertFn = () => {
          if (currEntityValue) {
            patchState(store, setEntity<S>(currEntityValue, { selectId }));
          }
        };

        // Function for reverting changes to the DB when 'Undo' is clicked in the snackbar
        const dbRevertFn = async () => {
          try {
            if (currEntityValue) {
              await db.addEntity(collectionName, currEntityValue, options?.batchConfig?.revertBatch);
            }
          } catch (e) {
            console.error(e);
            throw e;
          }
        };

        // Add the patchFn, revertFn, dbRevertFn if this is a batch write
        options?.batchConfig?.patchFns?.push(patchFn);
        options?.batchConfig?.revertFns?.push(revertFn);
        options?.batchConfig?.dbRevertFns?.push(dbRevertFn);

        // optimistically remove locally, then in backend and revert if needed
        if (options?.optimistic || options?.batchConfig?.optimistic) {
          patchFn();
          try {
            await db.removeEntity(collectionName, id, options?.batchConfig?.batch);
            // it will only go into here when not in a batch setting
            // since there is no snackBarConfig in the a batch seting
            if (options?.snackBarConfig) {
              openSnackBarWithUndoOption(snackBar, options.snackBarConfig, [revertFn], [dbRevertFn]);
            }
          } catch (e) {
            // will only get here when it's not a batch
            revertFn();
            console.error(e);
            if (options?.snackBarConfig) {
              snackBar.open(
                options.snackBarConfig.failureMessage,
                '',
                options.snackBarConfig.config,
              );
            }
            throw e;
          }
        // update in backend and then locally if successful
        } else {
          // start loading icon
          options?.loading?.set(true);
          try {
            await db.removeEntity(collectionName, id, options?.batchConfig?.batch);
            // only patch if not using batch writes since if we're using
            // batch writes, we should be patching after the batch write
            // is successful
            if (!options?.batchConfig?.batch) {
              patchFn();
              if (options?.snackBarConfig) {
                openSnackBarWithUndoOption(snackBar, options.snackBarConfig, [revertFn], [dbRevertFn]);
              }
            }
          } catch (e) {
            console.error(e);
            // will only get here when it's not a batch
            if (options?.snackBarConfig) {
              snackBar.open(
                options.snackBarConfig.failureMessage,
                '',
                options.snackBarConfig.config,
              );
            }
            throw e;
          } finally {
            // stop loading icon
            options?.loading?.set(false);
          }
        }
      },
    })),
  );
}

/**
 * Select entities from store given the entityMap and queries.
 * Filters out any entities that have '_deleted' === true. In general
 * this shouldn't matter, but in case someone intentionally sets
 * the _deleted parameter, this adds more robustness.
 * Note: firestore supports setting and querying for null, but not
 * undefined. We filter out cases where the value is undefined
 * to protect against cases when people are doing a nested query
 * and some entity does not have a particular field, e.g.
 * [['__hashtagId', '==', q.__hashtagId]] when __hashtagId is
 * an optional parameter
 */
export function selectEntities<T>(entityMap: Record<string, T>, queryParams: QueryParams, queryOptions: QueryOptions): T[] {
  let filteredEntities = [];

  // APPLY '__id', '=='/in FILTERS
  const selectIdEqQueries = queryParams.filter((q) => q[0] === '__id' && q[1] === '==' && q[2] !== undefined);
  const uniqSelectEqIds = selectIdEqQueries.map((q) => q[2]).filter((q, i, a) => a.indexOf(q) === i);
  const selectIdInQueries = queryParams
    .filter((q) => q[0] === '__id' && q[1] === 'in' && q[2] !== undefined)
    .map((q) => [q[0], q[1], q[2].filter((v) => v !== undefined)])
    .filter((q) => q[2].length > 0);

  if (uniqSelectEqIds.length === 1 && entityMap[uniqSelectEqIds[0]] && !entityMap[uniqSelectEqIds[0]]['_deleted']) {
    // If there is exactly one '__id', we can start with that to filter
    filteredEntities.push(entityMap[uniqSelectEqIds[0]]);
  } else if (uniqSelectEqIds.length > 1) {
    // If there are more than one select id ==, then there cannot be any matches
    return [];
  } else if (selectIdInQueries.length > 0) {
    // If there is at least one 'in' query, start with that.
    const firstInIds = selectIdInQueries[0][2];
    filteredEntities = firstInIds.map((id) => entityMap[id]).filter((e) => e && !e['_deleted']);

    // Then apply remaining 'in' filters. See general filter section
    // for comments since this is just copied from that.
    if (selectIdInQueries.length > 1) {
      filteredEntities = filteredEntities.filter((e) => {
        return !selectIdInQueries.slice(1).find((f) => {
          const [key, rel, val] = f;
          return !(val.includes(e[key]));
        });
      });
    }
  } else {
    // Otherwise, start with the full list and filter further.
    filteredEntities = Object.keys(entityMap)
      .map((id) => entityMap[id])
      .filter((e) => e && !e['_deleted']);
  }

  // APPLY REMAINING FILTERS
  if (queryParams) {
    filteredEntities = filteredEntities.filter((e) => {
      // Looks for the first failed filter. If there exists any,
      // return false (filter it out)
      const filterValue = !queryParams.find((f) => {
        const [key, rel, val] = f;

        // already processed '__id', '=='/'in', so always passes this filter
        if (key === '__id' && (rel === '==' || rel === 'in')) {
          return false;
        }

        // value cannot be undefined. if it is, we ignore this query
        // parameter (so it always passes)
        if (val === undefined) {
          return false;
        }

        // we try to handle the same operations as Firestore for consistency
        switch (rel) {
          case '==':
            return !(e[key] === val);

          case '!=':
            return !(e[key] !== val);

          case '>=':
            return !(e[key] >= val);

          case '<=':
            return !(e[key] <= val);

          case '>':
            return !(e[key] > val);

          case '<':
            return !(e[key] < val);

          case 'array-contains':
            // If the parameter in question is optional, it should be filtered out
            return e[key] ? !e[key].includes(val) : true;

          case 'array-contains-any':
            // If the parameter in question is optional, it should be filtered out
            return e[key] ? !val.some((v) => e[key].includes(v)) : true;

          case 'in':
            return val.length > 0 && !val.includes(e[key]);

          case 'not-in':
            return val.includes(e[key]);

          default:
            return false;
        }
      });
      return filterValue;
    });
  }

  // Sort based on orderBy
  if (queryOptions?.orderBy) {
    // If orderBy is provided, will only return entities with that property
    // just like the Firestore API

    let orderings: [string, string][] = [];
    if (Array.isArray(queryOptions.orderBy)) {
      if (Array.isArray(queryOptions.orderBy[0])) {
        orderings = queryOptions.orderBy as [string, string][];
      } else {
        orderings = [queryOptions.orderBy as [string, string]];
      }
    } else {
      orderings = [[queryOptions.orderBy as string, 'asc']];
    }

    // Filter out entities missing any of the orderBy fields
    for (const [field] of orderings) {
      filteredEntities = filteredEntities.filter((e) => e[field] !== undefined && e[field] !== null);
    }

    filteredEntities.sort((a, b) => {
      for (const [field, order] of orderings) {
        if (a[field] < b[field]) return order === 'desc' ? 1 : -1;
        if (a[field] > b[field]) return order === 'desc' ? -1 : 1;
      }
      return 0;
    });
  }

  // Filter based on startAt/startAfter/endAt/endAfter
  // Note: Only supports single field orderBy for cursor pagination in local store mock for now
  if (queryOptions?.orderBy && (queryOptions?.startAt !== undefined || queryOptions?.startAfter !== undefined ||
      queryOptions?.endAt !== undefined || queryOptions?.endBefore !== undefined)) {
    let primaryField = '';
    if (Array.isArray(queryOptions.orderBy)) {
      if (Array.isArray(queryOptions.orderBy[0])) {
        primaryField = queryOptions.orderBy[0][0];
      } else {
        primaryField = queryOptions.orderBy[0] as string;
      }
    } else {
      primaryField = queryOptions.orderBy as string;
    }

    filteredEntities = filteredEntities.filter((e) => {
      const value = e[primaryField];
      if (queryOptions.startAt !== undefined && value < queryOptions.startAt) {
        return false;
      }
      if (queryOptions.startAfter !== undefined && value <= queryOptions.startAfter) {
        return false;
      }
      if (queryOptions.endAt !== undefined && value > queryOptions.endAt) {
        return false;
      }
      if (queryOptions.endBefore !== undefined && value >= queryOptions.endBefore) {
        return false;
      }
      return true;
    });
  }

  // Limit based on limit
  if (queryOptions?.limit !== undefined) {
    filteredEntities = filteredEntities.slice(0, queryOptions.limit);
  }

  return filteredEntities;
}

/**
 * Check whether the entity satisfies the query results.
 * We use this to double-check whether a 'removed' change was truly
 * removed from the backend or whether it just doesn't match
 * the query anymore.
 */
export function entityInQueryResults<T>(e: T, queryParams: QueryParams, queryOptions: QueryOptions): boolean {
  if (queryParams) {
    // Looks for the first failed filter. If there exists any,
    // return false
    const inQueryParams = !queryParams.find((f) => {
      const [key, rel, val] = f;

      // value cannot be undefined. if it is, we ignore this query
      // parameter (so it always passes)
      if (val === undefined) {
        return false;
      }

      // we try to handle the same operations as Firestore for consistency
      switch (rel) {
        case '==':
          return !(e[key] === val);

        case '!=':
          return !(e[key] !== val);

        case '>=':
          return !(e[key] >= val);

        case '<=':
          return !(e[key] <= val);

        case '>':
          return !(e[key] > val);

        case '<':
          return !(e[key] < val);

        case 'array-contains':
          // If the parameter in question is optional, it should be filtered out
          return e[key] ? !e[key].includes(val) : true;

        case 'array-contains-any':
          // If the parameter in question is optional, it should be filtered out
          return e[key] ? !val.some((v) => e[key].includes(v)) : true;

        case 'in':
          return !val.includes(e[key]);

        case 'not-in':
          return val.includes(e[key]);

        default:
          return false;
      }
    });

    if (!inQueryParams) {
      return false;
    }
  }

  // Filter based on startAt/startAfter/endAt/endAfter
  if (queryOptions?.orderBy && (queryOptions?.startAt !== undefined || queryOptions?.startAfter !== undefined ||
      queryOptions?.endAt !== undefined || queryOptions?.endBefore !== undefined)) {
    const value = e[queryOptions.orderBy as string];
    if (queryOptions.startAt !== undefined && value < queryOptions.startAt) {
      return false;
    }
    if (queryOptions.startAfter !== undefined && value <= queryOptions.startAfter) {
      return false;
    }
    if (queryOptions.endAt !== undefined && value > queryOptions.endAt) {
      return false;
    }
    if (queryOptions.endBefore !== undefined && value >= queryOptions.endBefore) {
      return false;
    }
  }

  return true;
}

export async function processLoadQueries<T extends { __id: string }>(entities: T[], loadQueries: (entity: T) => EntityLoadQuery<AnyEntity>[]) {
  if (entities.length > 0) {
    // create a matrix of queries, each row corresponding to a given entity
    const queriesByEntity = entities.map((entity) => loadQueries!(entity));

    // transpose the matrix so each row corresponds to all queries for the same query type
    const queriesByQueryType = queriesByEntity[0].map((_, colIndex) => queriesByEntity.map((row) => row[colIndex]));

    // Process all query types concurrently
    await Promise.all(queriesByQueryType.map(async (queriesForOneType) => {
      // Seeing if we can optimize by collapsing equality queries into 'in' queries
      const optimizedQueries = EntityLoadQuery.optimize(queriesForOneType);

      // Process queries concurrently using Promise.all
      await Promise.all(optimizedQueries.filter((q) => !!q).map(async (query) => {
        // Firestore throws an error if an 'in' query is executed with an empty array.
        // Therefore, we skip executing any queries that have an 'in' clause with an empty array.
        // Example: ['__id', 'in', []]
        if (!query.queryParams.some((param) => Array.isArray(param[2]) && param[2].length === 0 && param[1] === 'in')) {
          await query.store.load(query.queryParams, query.queryOptions, query.loadQueries);
        }
      }));
    }));
  }
}

export class EntityLoadQuery<T> {
  collection: string;
  queryParams: QueryParams;
  queryOptions: QueryOptions;
  loadQueries: (entity: T) => EntityLoadQuery<AnyEntity>[];
  store;

  constructor(
    collection: string,
    store,
    queryParams: QueryParams,
    queryOptions: QueryOptions,
    loadQueries?: (entity: T) => EntityLoadQuery<AnyEntity>[],
  ) {
    this.collection = collection;
    this.queryParams = queryParams;
    this.queryOptions = queryOptions;
    this.loadQueries = loadQueries;
    this.store = store;
  }

  // Checks if there is a single equality query of the same type
  // that could be transformed into an 'in' query
  static areBatchableEqualityQueries<T>(queries: EntityLoadQuery<T>[]): boolean {
    if (queries.length === 0) return false;

    // check if there is only one queryParam for each query and no queryOptions
    const hasSingleQueryParamAndNoOptions = queries.every((q) => {
      return q.queryParams.length === 1 && (!q.queryOptions || Object.keys(q.queryOptions).length === 0);
    });

    if (!hasSingleQueryParamAndNoOptions) return false;

    // Finally, verify that every query is filtering on the exact same field
    // (e.g., they are all querying '__userId') AND that they are all using the
    // exact equality operator ('=='). This ensures they can be safely collapsed
    // into a single 'in' query (e.g., '__userId in [1, 2, 3]').
    const firstField = queries[0].queryParams[0][0];
    return queries.every((q) => q.queryParams[0][0] === firstField && q.queryParams[0][1] === '==');
  }

  // This currently only optimizes for N+1 queries, transforming input queries
  // with a single where equality query (e.g. [['__postId', '==', x]]) and no queryParams.
  // Transform this into 'in' queries, combining up to 30 equality clauses
  // at the same time, https://firebase.google.com/docs/firestore/query-data/queries#in_and_array-contains-any.
  static optimize<T>(queries: EntityLoadQuery<T>[]): EntityLoadQuery<T>[] {
    // Optimization: batch N individual equality queries (e.g. [['__userId', '==', x]])
    // into ceil(N/30) Firestore 'in' queries. This solves the N+1 problem where
    // streaming N parent entities would otherwise create N individual child listeners.
    //
    // Tradeoff: batching changes the query key, which means per-query lastLoadTime
    // tracking cannot efficiently provide incremental (delta-only) loads when the
    // batch composition changes (entity added/removed). However, the reduction from
    // N separate DB reads to 1 batched read far outweighs the cost of occasionally
    // re-fetching already-loaded child documents.

    if (this.areBatchableEqualityQueries<T>(queries)) {
      // get the field we are querying against
      const collection: string = queries[0].collection;
      const field: string = queries[0].queryParams[0][0];
      const loadQs: (entity: T) => EntityLoadQuery<AnyEntity>[] = queries[0].loadQueries;

      // We no longer chunk into groups of 30 here. Instead, we bundle ALL IDs into a single 'in'
      // query. The `load()` method will intercept this unified query, generate a single `newLoadTime`,
      // and perform the 30-item chunking internally. This guarantees that all entities requested
      // together receive the exact same timestamp.
      const ids = queries.map((q) => q.queryParams[0][2]);
      return [new EntityLoadQuery<T>(collection, queries[0].store, [[field, 'in', ids]], {}, loadQs)];
    } else {
      return queries;
    }
  }
}

export class EntityStreamQuery<T> {
  collection: string;
  queryParams: QueryParams;
  queryOptions: QueryOptions;
  streamQueries: (entity: T) => EntityStreamQuery<AnyEntity>[];
  store;

  constructor(
    collection: string,
    store,
    queryParams: QueryParams,
    queryOptions: QueryOptions,
    streamQueries?: (entity: T) => EntityStreamQuery<AnyEntity>[],
  ) {
    this.collection = collection;
    this.queryParams = queryParams;
    this.queryOptions = queryOptions;
    this.streamQueries = streamQueries;
    this.store = store;
  }

  // Checks if there is a single equality query of the same type
  // that could be transformed into an 'in' query
  static areBatchableEqualityQueries<T>(queries: EntityStreamQuery<T>[]): boolean {
    if (queries.length === 0) return false;

    // check if there is only one queryParam for each query and no queryOptions
    const hasSingleQueryParamAndNoOptions = queries.every((q) => {
      return q.queryParams.length === 1 && (!q.queryOptions || Object.keys(q.queryOptions).length === 0);
    });

    if (!hasSingleQueryParamAndNoOptions) return false;

    // Finally, verify that every query is filtering on the exact same field
    // (e.g., they are all querying '__userId') AND that they are all using the
    // exact equality operator ('=='). This ensures they can be safely collapsed
    // into a single 'in' query (e.g., '__userId in [1, 2, 3]').
    const firstField = queries[0].queryParams[0][0];
    return queries.every((q) => q.queryParams[0][0] === firstField && q.queryParams[0][1] === '==');
  }

  // This currently only optimizes for N+1 queries, transforming input queries
  // with a single where equality query (e.g. [['__postId', '==', x]]) and no queryParams.
  // Transform this into 'in' queries, combining up to 30 equality clauses
  // at the same time, https://firebase.google.com/docs/firestore/query-data/queries#in_and_array-contains-any.
  static optimize<T>(queries: EntityStreamQuery<T>[]): EntityStreamQuery<T>[] {
    // Optimization: batch N individual equality queries into ceil(N/30) Firestore
    // 'in' queries. For streams, the pairwise() diffing in processStreamQuery()
    // ensures that only changed parent entities trigger nested queries. This means
    // the initial batch of N entities gets optimally collapsed, while subsequent
    // individual changes create small (typically 1-element) listeners.
    //
    // Listener lifecycle: batched 'in' listeners share the parent component's
    // DestroyRef for cleanup, matching the behavior of individual listeners.

    if (this.areBatchableEqualityQueries<T>(queries)) {
      // get the field we are querying against
      const collection: string = queries[0].collection;
      const field: string = queries[0].queryParams[0][0];
      const streamQs: (entity: T) => EntityStreamQuery<AnyEntity>[] = queries[0].streamQueries;

      const ids = queries.map((q) => q.queryParams[0][2]);
      return [new EntityStreamQuery<T>(collection, queries[0].store, [[field, 'in', ids]], {}, streamQs)];
    } else {
      return queries;
    }
  }
}
