# Stream System Architecture

This document details the code-level architecture of the `stream()` method. While `load()` is a one-shot fetch, `stream()` maintains an active websocket to Firestore. For a high-level overview of our querying strategy, refer to [querying-strategy.md](./querying-strategy.md).

## 1. Data Structures & Connection Caching

Because websockets are expensive and Firestore limits active listeners (100 concurrent `in` queries per client), we aggressively cache and multiplex connections.

The `CachedListenersService` maintains the cache for complex legacy queries:

```typescript
// From cached-listeners.service.ts
// Key: "collection.queryParams.queryOptions"
private connectionByQueryKey: Record<string, CachedConnection> = {};

export interface CachedConnection {
  queryKey: string;
  registeredSet: Set<DestroyRef>; // Tracks active components
}
```

Separately, the `CachedListenersService` maintains a map of generic `StreamMultiplexer` instances, which are delegated to handle simple queries:

```typescript
// From cached-listeners.service.ts
// Key: "collection.field"
private streamMultiplexers = new Map<string, StreamMultiplexer>();
```

Inside the `StreamMultiplexer` class itself, the state is split to track component lifecycles and batch pools:

```typescript
// From stream-multiplexer.ts
export class StreamMultiplexer {
  // Bi-directional tracking between a unique ID and the components (DestroyRefs) that requested it
  private destroyRefsById = new Map<string, Set<DestroyRef>>();
  private idsByDestroyRef = new Map<DestroyRef, Set<string>>();
  
  // Two pools of active Firestore websocket connections
  private batchedListeners: Array<{ ids: string[], unsubscribe: () => void }> = []; // Full batches of 30
  private singleListeners: Array<{ ids: string[], unsubscribe: () => void }> = []; // Sparse streams
}
```

## 2. The `stream()` Flow Walkthrough

```mermaid
sequenceDiagram
    participant Component
    participant Store
    participant CachedListeners as CachedListenersService
    participant DB as DatabaseService

    Component->>Store: stream(queryParams, queryOptions, injector, streamQueries)
    Store->>CachedListeners: processStreamQuery(collection, store, queryParams, queryOptions, injector, streamQueries)
    
    alt Connection Exists in Cache
        CachedListeners->>CachedListeners: Add component's DestroyRef to connection.registeredSet
    else Connection New
        CachedListeners->>CachedListeners: Create connection.registeredSet with DestroyRef
        CachedListeners->>CachedListeners: Initialize connectionByQueryKey[queryKey]
        CachedListeners->>DB: streamEntitiesChanges(collection, queryParams, queryOptions)
        DB-->>CachedListeners: Observable of DocumentChanges (added/modified/removed)
        CachedListeners->>Store: handleStreamChanges(added, modified, removed)
    end

    rect rgb(255, 240, 245)
        Note over CachedListeners: Nested Streaming Setup
        CachedListeners->>Store: computed selectEntities(queryParams, queryOptions)
        CachedListeners->>CachedListeners: toObservable(streamEntities)
        CachedListeners->>CachedListeners: pipe(pairwise()) to get added/modified parent docs
        loop For each change batch
            CachedListeners->>CachedListeners: Map to streamQueries(doc)
            CachedListeners->>CachedListeners: Transpose and optimize via EntityStreamQuery.optimize()
            CachedListeners->>CachedListeners: Recursively call processStreamQuery() for nested queries
        end
    end
```

### Step 1: Execution Path Split (Legacy vs Optimized)

When a component calls `stream()`, the execution path dynamically splits based on the query complexity.

#### Path A: The Legacy/Complex Path (`processStreamQuery`)
For complex queries (inequalities, limits, multi-field), we fall back to a standard connection cache using `CachedConnection`.
- **Deduplication**: If the exact `queryKey` already exists, we simply add the component's `DestroyRef` to the `registeredSet` and skip database work.
- **Fetch & Soft Deletes**: If new, we open a `streamEntitiesChanges` websocket to Firestore. The stream automatically filters incoming payloads, intercepting documents where `_deleted == true` and routing them to the store as deletions rather than modifications.

#### Path B: The Optimized Equality Path (`processSimpleStreamQuery`)
For simple equality queries (`==`, `in`), binding the websocket lifecycle strictly to the exact query string causes massive teardown churn. If a component requests `in [u1, u2, u3]` and then drops `u2`, the legacy framework would destroy the whole listener and rebuild `in [u1, u3]`.

Instead, we route these to the **Global Stream Multiplexer**. The component passes its requested IDs to `StreamMultiplexer.registerIds()`, which evaluates whether to spawn a new sparse stream or merge it into an existing batch.

### Step 2: Reactive Nested Streaming

Once the stream is established (from either Path A or Path B), it begins patching new data into the NgRx store. This triggers the nested streaming pipeline.

Handling nested streams is notoriously complex. We cannot simply listen to the `added`/`modified` payloads coming directly from the Firestore websocket, because we deduplicate parent streams globally. A parent stream might be serving three different components, but component C has a unique nested query it needs to trigger for those parents.

**The Solution:** We create a secondary "store stream" that monitors the *local NgRx store* for the parent entities. 

```typescript
// 1. Create a reactive signal tracking the parent entities in the store
const streamEntities = computed(() => {
  return store.selectEntities(queryParams, queryOptions);
});

// 2. Convert to an RxJS pipeline to diff changes (pairwise)
toObservable(streamEntities, { injector }).pipe(
  map(entities => /* ... convert to ID map ... */),
  startWith({}),
  pairwise(), // Compare current vs previous
  map(([prevEntities, currEntities]) => {
    // 3. Diffing logic: determine what was truly added/modified in the store
    const changedEntities = [];
    for (const key in currEntities) {
      if (!(key in prevEntities)) {
        changedEntities.push({ type: 'added', doc: currEntities[key] });
      } else if (currEntities[key]['_updatedAt'] !== prevEntities[key]['_updatedAt']) {
        changedEntities.push({ type: 'modified', doc: currEntities[key] });
      }
    }
    return changedEntities;
  }),
).subscribe(async (changes) => {
  // 4. For every modified/added parent entity, execute its nested streams
  const queriesByEntity = changes.map((change) => streamQueries(change.doc));
  
  // 5. Transpose the matrix: [QueryType][Entities]
  const queriesByQueryType = queriesByEntity[0].map((_, colIndex) => 
    queriesByEntity.map((row) => row[colIndex])
  );

  // 6. Optimize and recursively stream each query type
  queriesByQueryType.forEach((queriesForOneType) => {
    const optimizedQueries = EntityStreamQuery.optimize(queriesForOneType);
    // Concurrently run processStreamQuery() recursively for the child queries
  });
});
```

As the store iterates over the changed parent entities, it collects an array of nested queries for *each* parent. This forms a 2D array: `[Parent Index][Query Index]`. To optimize these queries and prevent an N+1 cascade of websocket connections, we group them by their *query type* across all parents by transposing the matrix:

```mermaid
graph TD
    subgraph "Original Layout (By Parent Entity)"
    E1["Entity 1<br/>[QueryA, QueryB]"]
    E2["Entity 2<br/>[QueryA, QueryB]"]
    E3["Entity 3<br/>[QueryA, QueryB]"]
    end

    subgraph "Transposed Layout (By Query Type)"
    QA["Query A List<br/>[Entity 1's Query A, Entity 2's Query A, Entity 3's Query A]"]
    QB["Query B List<br/>[Entity 1's Query B, Entity 2's Query B, Entity 3's Query B]"]
    end

    E1 -.-> QA
    E1 -.-> QB
    E2 -.-> QA
    E2 -.-> QB
    E3 -.-> QA
    E3 -.-> QB
```

`EntityStreamQuery.optimize()` detects multiple `==` queries for the same field and collapses them into a single massive `in` query containing all requested IDs. This ensures nested queries execute reliably regardless of how the parent entity arrived in the store. The resulting massive `in` query is recursively passed back into `stream()`. Because nested streams are strictly prohibited from using complex conditions, they **always** hit Path B (the Stream Multiplexer), allowing them to be efficiently structurally batched across the entire application.

### Step 3: Multiplexer Background Operations (Smart Repacking)

As users navigate the app and new data arrives, the optimized Path B multiplexer faces two background challenges over time:

1. **New ID Sprawl**: When a new parent entity is added to the store (e.g., via pagination), it triggers a new nested query. We *cannot* immediately add this newly requested ID into an existing batched websocket, because modifying a Firestore listener requires tearing it down and rebuilding it, causing UI flicker. Instead, the multiplexer spins up a temporary "sparse" stream specifically for the new IDs, adding it to the `singleListeners` pool.
2. **Orphaned IDs**: As components unmount (detailed in Step 4), IDs become "orphaned" (reference count drops to 0). If they are in an active batch, **we do not tear down the listener**. Their data simply continues flowing into the store where the UI safely ignores it.

To prevent both orphaned IDs and sparse single listeners from piling up and eating our 100-listener limit, the multiplexer constantly monitors the pools. If either threshold is crossed (too many orphans, or too many single listeners), it executes two garbage collection passes:

**1. Dead Stream Purging (`cleanupEmptyListeners`)**:
Before attempting a complex repack, the system identifies any batch or single listener where *every single ID* has 0 active holds. These completely abandoned streams are immediately unsubscribed and purged from the system, freeing up websocket connections with zero overhead.

**2. Mathematical Repacking (`executeSmartRepack`)**:
For the remaining streams that contain a mix of active and orphaned IDs, the multiplexer executes a greedy algorithm to mathematically consolidate them:

```typescript
// From stream-multiplexer.ts: executeSmartRepack()

// 1. Gather all "sparse" single listeners and candidate batches (<= 25 active IDs)
const candidateBatches = this.batchedListeners
  .filter(b => b.activeCount <= 25)
  .sort((a, b) => a.activeCount - b.activeCount);

// 2. Greedily calculate if absorbing a sparse batch reduces the total stream count
for (let i = 0; i < candidateBatches.length; i++) {
  currentT.push(candidateBatches[i].batch);
  currentA += candidateBatches[i].activeCount;

  // If tearing down these batches and packing them with the single listeners 
  // requires fewer total chunks of 30 than we currently have running...
  const newBatchesCount = Math.ceil((S + currentA) / 30);
  const reduction = S + currentT.length - newBatchesCount;

  if (reduction > bestReduction) {
    bestReduction = reduction;
    bestT = [...currentT]; // Save these batches for teardown
  }
}
```

To ensure absolutely zero UI flickering during this repack, the multiplexer implements an **overlapping teardown** mechanism.

```typescript
// From stream-multiplexer.ts: startNewBatches()

// We pass the old sockets as an argument, but we do NOT unsubscribe them yet.
const unsubscribeBatch = this.db.streamEntitiesChanges(this.collection, queryParams, {}).subscribe(changes => {
  this.patchToStore(changes, queryParams);
  
  if (isFirstEmission) {
    isFirstEmission = false;
    // Only after the new socket has successfully connected and emitted its first 
    // payload do we tear down the old sockets it replaces!
    this.teardownOldListeners(oldBatchesToTeardown);
  }
});
```

### Step 4: Component Lifecycle & Graceful Teardown

When a component is finally destroyed, it triggers the teardown sequence. Because we have two different caching strategies, teardown is handled differently for Path A vs Path B.

#### Path A Teardown: Complex Queries
For standard cached connections, the `CachedListenersService` waits 5 seconds (the "Grace Period") before unsubscribing from Firestore. If the user clicks a link and navigates away but immediately comes back, we don't want to tear down and rebuild the websocket, which causes UI flicker and burns DB reads.

```typescript
// From cached-listeners.service.ts
destroyRef.onDestroy(() => {
  setTimeout(() => {
    connection.registeredSet.delete(destroyRef);
    if (connection.registeredSet.size === 0) {
      // Last component listening to this exact query string was destroyed
      this.closeConnection$.next(connection.queryKey); 
      delete this.connectionByQueryKey[connection.queryKey];
    }
  }, 5000); // 5-second Grace Period
});
```

#### Path B Teardown: Stream Multiplexer
For simple multiplexed queries, `StreamMultiplexer` also employs a 5-second grace period. However, because a component might have requested a dozen specific IDs, the multiplexer must selectively remove that component's "claim" on each individual ID. 

```typescript
// From stream-multiplexer.ts
destroyRef.onDestroy(() => {
  setTimeout(() => {
    let triggeredRemove = false;
    
    // Retrieve all specific IDs requested by this component
    const idsToClean = this.idsByDestroyRef.get(destroyRef);
    if (idsToClean) {
      idsToClean.forEach(id => {
        const registeredSet = this.destroyRefsById.get(id);
        if (registeredSet && registeredSet.has(destroyRef)) {
          registeredSet.delete(destroyRef); // Remove claim
          
          if (registeredSet.size === 0) {
            this.destroyRefsById.delete(id); // ID is now entirely orphaned
            triggeredRemove = true;
          }
        }
      });
      this.idsByDestroyRef.delete(destroyRef);
    }
    
    // If IDs were orphaned, evaluate if we should garbage collect
    if (triggeredRemove) {
      this.cleanupEmptyListeners(); // Immediately purge fully abandoned sockets
      if (this.hasBatchWithTooManyOrphans()) {
        this.executeSmartRepack(); // Optional background repack
      }
    }
  }, 5000);
});
```

As seen in the code, tearing down Path B rarely results in an immediate websocket disconnection unless a socket is 100% abandoned. Most often, the IDs simply become "orphaned" and are cleaned up asynchronously during the next Smart Repack.
