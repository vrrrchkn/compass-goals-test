import { DestroyRef } from '@angular/core';
import { DatabaseService } from './database.service';
import { entityInQueryResults } from '../store/app.store';
import { queryLog } from './query-logger';
import { QueryParams, AnyEntity } from '../store/app.model';

/**
 * StreamMultiplexer optimizes Firestore realtime subscriptions by multiplexing multiple
 * independent component requests into a minimal number of batched 'in' queries.
 *
 * It manages two pools of websockets:
 * 1. `batchedListeners`: fully packed 'in' queries (chunks of 30 IDs).
 * 2. `singleListeners`: sparse 'in' queries handling newly requested IDs.
 *
 * It balances stream connection limits with UI rendering performance by maintaining
 * sparse streams until a threshold is reached, at which point it automatically triggers
 * an `executeSmartRepack` to consolidate streams and free up websocket connections.
 *
 * It tracks component lifecycles using `DestroyRef` to gracefully tear down streams
 * when components are destroyed and their requested IDs become "orphaned".
 */
export class StreamMultiplexer<T extends AnyEntity = AnyEntity> {
  // Maps a unique query value ID (e.g., a specific user ID) to the set of component DestroyRefs that requested it.
  private destroyRefsById = new Map<string, Set<DestroyRef>>();

  // Maps a component's DestroyRef to the set of IDs it requested. This allows us to safely clean up all of a component's
  // requested IDs when it is destroyed, even if it called registerIds multiple times.
  private idsByDestroyRef = new Map<DestroyRef, Set<string>>();

  // Tracks optimized batches of up to 30 IDs
  private batchedListeners: Array<{ ids: string[], unsubscribe: (() => void) | null }> = [];

  // Tracks newly added small groups of IDs that haven't been repacked yet
  private singleListeners: Array<{ ids: string[], unsubscribe: (() => void) | null }> = [];

  // Threshold for determining when a batch is "sparse" enough to warrant evaluating a repack operation.
  private readonly MAX_ORPHANED_IDS_PER_BATCH = 10;

  // Threshold for determining when we have accumulated enough single listeners to warrant repacking them into a batch.
  private readonly MAX_SINGLE_LISTENERS_BEFORE_REPACK = 10;

  constructor(
    private collection: string,
    private field: string,
    private db: DatabaseService,
    private store: { handleStreamChanges(entitiesToAdd: T[], entitiesToModify: T[], entitiesToRemove: string[]): void }, // NgRx Signal Store with handleStreamChanges
  ) {}

  /**
   * Checks if an ID is currently being actively streamed by any component.
   */
  isIdActive(id: string): boolean {
    return this.destroyRefsById.has(id) && this.destroyRefsById.get(id)!.size > 0;
  }

  /**
   * Registers a list of IDs to be streamed from Firestore.
   * Duplicate requests for the same ID are deduplicated.
   * Automatically handles teardown when the provided destroyRef fires.
   */
  registerIds(ids: string[], destroyRef: DestroyRef) {
    queryLog(`[StreamMultiplexer] registerIds called with: [${Array.from(ids).join(', ')}]`);
    const newIds: string[] = [];

    // We maintain a reverse lookup from DestroyRef -> IDs to easily clean up when the component is destroyed.
    let idsForDestroyRef = this.idsByDestroyRef.get(destroyRef);
    const isFirstRegistrationForRef = !idsForDestroyRef;

    // Initialize the set if this is the very first time this DestroyRef is calling registerIds()
    if (!idsForDestroyRef) {
      idsForDestroyRef = new Set();
      this.idsByDestroyRef.set(destroyRef, idsForDestroyRef);
    }

    ids.forEach((id) => {
      // Add the requested ID to the component's tracking set so it can be safely cleaned up later
      idsForDestroyRef.add(id);

      // Look up if this exact ID is already being actively streamed by anyone else in the application
      let registeredSet = this.destroyRefsById.get(id);
      if (!registeredSet) {
        // First time this ID has been requested anywhere!
        // We create a new Set to track all the specific DestroyRefs that have requested it.
        registeredSet = new Set();
        this.destroyRefsById.set(id, registeredSet);

        // Track this as a new ID that needs to be streamed
        newIds.push(id);
      }
      registeredSet.add(destroyRef);
    });

    // Handle teardown when the component is destroyed
    if (isFirstRegistrationForRef) {
      destroyRef.onDestroy(() => {
        setTimeout(() => {
          let triggeredRemove = false;

          // Retrieve the dynamically accumulated set of IDs that were requested by this specific component's DestroyRef.
          // By pulling from this Map instead of a closed-over lexical variable, we ensure we clean up ALL IDs
          // requested across multiple calls to registerIds() by the same component.
          const idsToClean = this.idsByDestroyRef.get(destroyRef);
          if (idsToClean) {
            queryLog(`[StreamMultiplexer] Component destroyed 5 seconds ago! Releasing its holds on IDs: [${Array.from(idsToClean).join(', ')}]`);
            idsToClean.forEach((id) => {
              const registeredSet = this.destroyRefsById.get(id);
              if (registeredSet && registeredSet.has(destroyRef)) {
                // Remove this component's claim to the ID
                registeredSet.delete(destroyRef);

                // If no other components are currently listening to this ID,
                // completely remove it from the globally active set.
                if (registeredSet.size === 0) {
                  this.destroyRefsById.delete(id);
                  triggeredRemove = true;
                }
              }
            });

            // Cleanup the tracking Map itself to prevent memory leaks
            this.idsByDestroyRef.delete(destroyRef);
          }

          if (triggeredRemove) {
            this.cleanupEmptyListeners();
            if (this.hasBatchWithTooManyOrphans()) {
              this.executeSmartRepack();
            }
          }
        }, 5000); // 5-second graceful shutdown period
      });
    }

    this.checkAndExecuteRepack(newIds);
  }

  /**
   * Evaluates whether the multiplexer should execute a repack operation.
   * A repack is executed if either:
   * 1. A new ID request pushes the projected single listener count over the MAX_SINGLE_LISTENERS_BEFORE_REPACK threshold.
   * 2. An orphaned batch cleanup check triggered this evaluation.
   *
   * If new IDs are requested but the threshold is not met, this method simply spins up
   * a single sparse stream for those IDs to prioritize immediate UI rendering speed.
   *
   * @param newIds - Array of newly requested IDs that are not yet streamed.
   */
  private checkAndExecuteRepack(newIds: string[]) {
    if (newIds.length > 0) {
      const numNewBatches = Math.ceil(newIds.length / 30);
      const projectedSingleListeners = this.singleListeners.length + numNewBatches;

      // If adding these new IDs would push us over the threshold, just execute a repack directly.
      // The repack logic will automatically pick up all unstreamed IDs.
      if (projectedSingleListeners >= this.MAX_SINGLE_LISTENERS_BEFORE_REPACK) {
        this.executeSmartRepack(newIds);
      } else {
        // Otherwise, spin up a new listener for the newly requested IDs
        const newChunks = this.chunkArray(newIds, 30);
        const newBatches = this.startNewBatches(newChunks, []);

        // We separate full batches from sparse single listeners
        newBatches.forEach((b) => {
          if (b.ids.length === 30) {
            this.batchedListeners.push(b);
          } else {
            this.singleListeners.push(b);
          }
        });
      }
    }
  }

  /**
   * Completely tears down all active streams and resets the multiplexer state.
   * Useful when the user logs out or the entire parent collection listener is destroyed.
   */
  teardownAll() {
    this.batchedListeners.forEach((b) => {
      if (b.unsubscribe) b.unsubscribe();
    });
    this.batchedListeners = [];

    this.singleListeners.forEach((s) => {
      if (s.unsubscribe) s.unsubscribe();
    });
    this.singleListeners = [];

    this.destroyRefsById.clear();
    this.idsByDestroyRef.clear();
  }

  /**
   * Identifies any listeners (both single and batched) where EVERY SINGLE ID has 0 active holds.
   * If an entire stream is completely abandoned, it is immediately unsubscribed and purged to prevent
   * dead sockets from hanging around indefinitely.
   */
  private cleanupEmptyListeners() {
    const activeIds = new Set(this.destroyRefsById.keys());

    const emptyBatches = this.batchedListeners.filter((b) => b.ids.every((id) => !activeIds.has(id)));
    if (emptyBatches.length > 0) {
      queryLog(`[StreamMultiplexer] Purging ${emptyBatches.length} completely empty batched stream(s).`);
      emptyBatches.forEach((b) => {
        if (b.unsubscribe) {
          b.unsubscribe();
          b.unsubscribe = null;
        }
      });
      this.batchedListeners = this.batchedListeners.filter((b) => !emptyBatches.includes(b));
    }

    const emptySingles = this.singleListeners.filter((s) => s.ids.every((id) => !activeIds.has(id)));
    if (emptySingles.length > 0) {
      queryLog(`[StreamMultiplexer] Purging ${emptySingles.length} completely empty single stream(s).`);
      emptySingles.forEach((s) => {
        if (s.unsubscribe) {
          s.unsubscribe();
          s.unsubscribe = null;
        }
      });
      this.singleListeners = this.singleListeners.filter((s) => !emptySingles.includes(s));
    }
  }

  /**
   * Checks if any of the currently active websocket listeners has too many "orphaned" IDs
   * (IDs that are being streamed from Firestore but are no longer requested by any component).
   */
  private hasBatchWithTooManyOrphans(): boolean {
    return this.batchedListeners.some((batch) => {
      const orphans = batch.ids.filter((id) => {
        const refs = this.destroyRefsById.get(id);
        return !refs || refs.size === 0;
      }).length;
      return orphans >= this.MAX_ORPHANED_IDS_PER_BATCH;
    });
  }

  /**
   * Consolidates sparse streams and tears down bloated batches.
   *
   * It uses a greedy mathematical algorithm to evaluate "candidate batches" (those with <= 25 active IDs)
   * and determine if tearing them down and bundling their active IDs with the single listeners will
   * result in a net reduction in the total number of websocket streams.
   *
   * Note: This method does not check threshold conditions before executing. Callers
   * (e.g. checkAndExecuteRepack) must verify that a repack is strictly necessary
   * before invoking this method.
   *
   * @param newIds - Array of newly requested IDs that need to be streamed.
   */
  private executeSmartRepack(newIds: string[] = []) {
    queryLog(`[StreamMultiplexer] Smart Repack Triggered!`);

    const activeIds = new Set(this.destroyRefsById.keys());

    // 1. Gather all single listeners and new IDs into one pool
    const singleIds: string[] = [];
    this.singleListeners.forEach((s) => singleIds.push(...s.ids.filter((id) => activeIds.has(id))));
    singleIds.push(...newIds);

    const S = singleIds.length;

    // 2. Identify sparse batches (<= 25 active IDs) as candidates for mathematical reduction
    const candidateBatches = this.batchedListeners
      .map((batch) => ({
        batch,
        activeCount: batch.ids.filter((id) => activeIds.has(id)).length,
      }))
      .filter((b) => b.activeCount <= 25);

    // 3. Sort candidates ascending so we combine the sparsest batches first
    candidateBatches.sort((a, b) => a.activeCount - b.activeCount);

    // Baseline reduction: bundling all single listeners into tight chunks
    let bestReduction = S > 0 ? S - Math.ceil(S / 30) : 0;
    let bestT: Array<{ ids: string[], unsubscribe: (() => void) | null }> = [];

    let currentA = 0;
    const currentT: Array<{ ids: string[], unsubscribe: (() => void) | null }> = [];

    // 4. Greedily evaluate absorbing sparse batches to maximize stream reduction
    for (let i = 0; i < candidateBatches.length; i++) {
      currentT.push(candidateBatches[i].batch);
      currentA += candidateBatches[i].activeCount;

      const newBatchesCount = Math.ceil((S + currentA) / 30);
      const reduction = S + currentT.length - newBatchesCount;

      if (reduction > bestReduction) {
        bestReduction = reduction;
        bestT = [...currentT];
      }
    }

    // 5. Ensure we also forcibly tear down any bloated batches (>= 10 orphans)
    // even if they didn't mathematically reduce the total stream count.
    const bloatedBatches = this.batchedListeners.filter((batch) => {
      const orphans = batch.ids.filter((id) => !activeIds.has(id)).length;
      return orphans >= this.MAX_ORPHANED_IDS_PER_BATCH;
    });

    bloatedBatches.forEach((b) => {
      if (!bestT.includes(b)) {
        bestT.push(b);
      }
    });

    const batchesToTeardown = bestT;
    const singleListenersToTeardown = [...this.singleListeners];

    // 6. Collect all the actively requested IDs from the streams we are about to tear down
    const idsToChunk: string[] = [...singleIds];
    batchesToTeardown.forEach((b) => {
      idsToChunk.push(...b.ids.filter((id) => activeIds.has(id)));
    });

    // 7. If there's nothing left to stream, just clean up state and return
    if (idsToChunk.length === 0) {
      this.finalizeRepackState(batchesToTeardown, singleListenersToTeardown, []);
      return;
    }

    // 8. Break the collected IDs into optimal chunks of 30 for Firestore 'in' queries
    const newChunks = this.chunkArray(idsToChunk, 30);

    // 9. Spin up the new websocket streams, passing the old ones to be torn down only AFTER the new ones emit data
    const newBatches = this.startNewBatches(newChunks, [...batchesToTeardown, ...singleListenersToTeardown]);

    // 10. Update our internal tracking arrays to reflect the new state
    this.finalizeRepackState(batchesToTeardown, singleListenersToTeardown, newBatches);
  }

  /**
   * Opens new Firestore snapshot streams for the given chunks of IDs.
   *
   * @param newChunks - The fully chunked arrays of IDs to stream (max 30 per chunk).
   * @param oldBatchesToTeardown - The old websocket listeners that these new chunks are replacing.
   *                               They are only torn down *after* the new stream emits its first
   *                               payload, preventing UI flickering.
   */
  private startNewBatches(newChunks: string[][], oldBatchesToTeardown: Array<{ ids: string[], unsubscribe: (() => void) | null }>) {
    if (newChunks.length > 0) {
      queryLog(`[StreamMultiplexer] Opening ${newChunks.length} new websocket stream(s) for chunks:`);
      newChunks.forEach((c) => queryLog(`   - [${c.join(', ')}]`));
    }
    const newBatches: Array<{ ids: string[], unsubscribe: (() => void) | null }> = [];

    newChunks.forEach((chunk) => {
      let isFirstEmission = true;
      const queryParams: QueryParams = chunk.length === 1 ?
        [[this.field, '==', chunk[0]]] :
        [[this.field, 'in', chunk]];
      const unsubscribeBatch = this.db.streamEntitiesChanges<T>(this.collection, queryParams, {}).subscribe((changes) => {
        this.patchToStore(changes, queryParams);
        if (isFirstEmission) {
          isFirstEmission = false;
          // Trigger teardown of old sockets that this new socket replaces
          this.teardownOldListeners(oldBatchesToTeardown);
        }
      });
      newBatches.push({ ids: chunk, unsubscribe: () => unsubscribeBatch.unsubscribe() });
    });
    return newBatches;
  }

  /**
   * Unsubscribes from the old listener sockets to clean up the network connections.
   */
  private teardownOldListeners(oldBatches: Array<{ ids: string[], unsubscribe: (() => void) | null }>) {
    if (oldBatches.length > 0) {
      queryLog(`[StreamMultiplexer] Tearing down ${oldBatches.length} old websocket stream(s).`);
      oldBatches.forEach((b) => {
        queryLog(`   - [${b.ids.join(', ')}]`);
        if (b.unsubscribe) {
          b.unsubscribe();
          b.unsubscribe = null;
        }
      });
    }
  }

  /**
   * Cleans up the multiplexer state arrays by removing the objects for the torn down streams
   * and pushing the newly created streams into the correct `batchedListeners` or `singleListeners` array.
   */
  private finalizeRepackState(
    oldBatchesToTeardown: Array<{ ids: string[], unsubscribe: (() => void) | null }>,
    oldSingleListenersToTeardown: Array<{ ids: string[], unsubscribe: (() => void) | null }>,
    newBatches: Array<{ ids: string[], unsubscribe: (() => void) | null }>,
  ) {
    this.batchedListeners = this.batchedListeners.filter((b) => !oldBatchesToTeardown.includes(b));
    this.singleListeners = this.singleListeners.filter((s) => !oldSingleListenersToTeardown.includes(s));

    newBatches.forEach((b) => {
      if (b.ids.length === 30) {
        this.batchedListeners.push(b);
      } else {
        this.singleListeners.push(b);
      }
    });
  }

  /**
   * Utility to split an array of IDs into smaller chunks (max 30 for Firestore 'in' queries).
   */
  private chunkArray(array: string[], size: number): string[][] {
    return Array.from({ length: Math.ceil(array.length / size) }, (v, i) => array.slice(i * size, i * size + size));
  }

  /**
   * Takes the raw DocumentChange payload from Firestore and formats it into
   * added/modified/removed arrays that the NgRx Signal Store can easily process.
   */
  private patchToStore(fbPayload: Array<{ type: string, docData: T }>, queryParams: QueryParams) {
    const entitiesToAdd = fbPayload
      .filter((dc) => dc.type === 'added' && !dc.docData['_deleted'])
      .map((dc) => dc.docData);

    const entitiesToModify = fbPayload
      .filter((dc) => dc.type === 'modified' && !dc.docData['_deleted'])
      .map((dc) => dc.docData);

    const entitiesToRemove = fbPayload
      .filter((dc) => dc.type === 'modified' && dc.docData['_deleted'])
      .map((dc) => dc.docData['__id']);

    const entitiesToModify2 = fbPayload
      .filter((dc) => dc.type === 'removed' && !entityInQueryResults(dc.docData, queryParams, {}))
      .map((dc) => dc.docData);

    const entitiesToRemove2 = fbPayload
      .filter((dc) => dc.type === 'removed' && entityInQueryResults(dc.docData, queryParams, {}))
      .map((dc) => dc.docData['__id']);

    this.store.handleStreamChanges(
      entitiesToAdd,
      [...entitiesToModify, ...entitiesToModify2],
      [...entitiesToRemove, ...entitiesToRemove2],
    );
  }
}
