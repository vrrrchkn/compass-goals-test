# Load System Architecture

This document details the code-level architecture of the `load()` method in the query system. For a high-level overview of our querying strategy, refer to [querying-strategy.md](./querying-strategy.md).

## 1. Data Structures & State Management

The load system relies on `CachedListenersService` to track when entities were last fetched. This ensures we only fetch data modified since the previous load (Delta Fetching).

We maintain two separate state dictionaries depending on the complexity of the query:

```typescript
// 1. Complex/General Queries: Cached by strict queryKey string
// Key: "collection.queryParams.queryOptions"
private lastLoadTime: Record<string, number> = {};

// 2. Simple Equality/In Queries: Cached per-entity
// Key: "collection.field:value"
private entityLoadTime: Record<string, number> = {};
```

## 2. The `load()` Flow Walkthrough

When a component calls `load(queryParams, queryOptions, loadQueries)`, it triggers a structured sequence:

```mermaid
sequenceDiagram
    participant Component
    participant Store
    participant CachedListeners as CachedListenersService
    participant DB as DatabaseService

    Component->>Store: load(queryParams, queryOptions, loadQueries)
    Store->>CachedListeners: isStreamForQuery(queryParams, queryOptions)
    alt Stream already exists
        CachedListeners-->>Store: true (Skip DB query, data is already streaming)
    else No active stream
        CachedListeners-->>Store: false
        Store->>CachedListeners: getLastLoadTime(queryParams, queryOptions)
        CachedListeners-->>Store: timestamp (or -1 if first time)
        alt has queryOptions or first time (lastLoadTime = -1)
            Store->>DB: getEntities(collection, queryParams + [_deleted == false])
            DB-->>Store: entitiesDelta
        else Incremental load (lastLoadTime exists)
            Store->>DB: getEntities(collection, queryParams + [_updatedAt > lastLoadTime, _deleted == false])
            DB-->>Store: entitiesDelta
        end
        Store->>Store: patchState(setEntities(entitiesDelta))
        
        Note over Store,DB: Soft Deletes Sync
        Store->>DB: getEntities(collection, queryParams + [_updatedAt > lastLoadTime, _deleted == true])
        DB-->>Store: deletedDelta
        Store->>Store: patchState(removeEntities(deletedDelta))
        
        Store->>CachedListeners: setLastLoadTime(queryParams, queryOptions, now)
    end
    
    rect rgb(240, 248, 255)
        Note over Store: Nested Queries Processing
        Store->>Store: selectEntities(queryParams, queryOptions)
        Store->>Store: processLoadQueries(entities, loadQueries)
        loop for each query type
            Store->>Store: EntityLoadQuery.optimize(queriesForOneType)
            Store->>Store: Concurrently run store.load() for each optimized query
        end
    end
    
    Store-->>Component: Complete
```

### Step 1: Initial Load & Execution Path Split

The `load()` method dynamically checks if the query is a simple, batchable equality query (`==` or `in` with no `queryOptions`) or a complex/legacy query (inequalities, limits, multi-field). 

#### Path A: The Legacy/Complex Path
For complex queries, we cache and deduplicate based on the exact query string.
1. **Deduplication (`isStreamForQuery`)**: Exits early if the exact query string is actively streaming.
2. **Delta Fetching**: Uses `lastLoadTime` to append `_updatedAt > lastLoadTime` to the query, fetches the delta, and patches the store.

#### Path B: The Optimized Equality Path (`==`, `in`)
For simple equality queries, we track active streams on a **per-entity** basis.
1. **Granular Deduplication (`isIdStreamed`)**: The system iterates through each requested ID and checks if it is actively streamed by the Global Multiplexer (a centralized `StreamMultiplexer` that tracks and batches active simple equality streams across the entire app to prevent duplicate DB listeners).
2. **Delta Fetching**: Any ID not actively streamed proceeds to fetch its delta. (If this is a large batch of IDs, it undergoes Time Bucketing—detailed in Step 3).

### Step 2: Nested Queries & Matrix Transposition

Once the parent entities are fully loaded and patched into the store (from either Path A or Path B), the store executes any provided `loadQueries` for nested children. 

When a parent list is loaded (e.g., 30 `User` docs), the store automatically calls nested queries for each element (e.g., loading `UserContext` for each user). Without optimization, this creates an N+1 cascade resulting in 31 separate database reads. 

The system solves this through structural batching. As the store iterates over the fetched parent entities, it collects an array of nested queries for *each* parent. This forms a 2D array: `[Parent Index][Query Index]`. To optimize these queries, we group them by their *query type* across all parents by transposing the matrix:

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

```typescript
// 1. Create a matrix: [Entity][Queries]
const queriesByEntity = entities.map((entity) => loadQueries(entity));

// 2. Transpose the matrix: [QueryType][Entities]
const queriesByQueryType = queriesByEntity[0].map((_, colIndex) => 
  queriesByEntity.map((row) => row[colIndex])
);

// 3. Optimize each query type
await Promise.all(queriesByQueryType.map(async (queriesForOneType) => {
  const optimizedQueries = EntityLoadQuery.optimize(queriesForOneType);
  // Concurrently run store.load() recursively for the child queries
  // ...
}));
```

`EntityLoadQuery.optimize()` detects multiple `==` queries for the same field and collapses them into a single massive `in` query containing all requested IDs. This massive `in` query is then passed recursively back into `load()`.

### Step 3: Time Bucketing & Convergence

When that massive recursive `in` query hits `load()` again, it falls into **Path B**. 

However, we face a temporal problem: we want to only fetch data that has changed (`_updatedAt > lastLoadTime`), but a batch of 30 different IDs might have 30 different `entityLoadTime`s! Some may have been loaded 2 minutes ago, some 10 minutes ago, and some never at all. If we split the DB queries exactly by `entityLoadTime`, we'd fracture the massive batch into dozens of separate DB reads, defeating the purpose of our matrix transposition.

Instead, we group the IDs into **5-minute Time Buckets**:

```typescript
// From app.store.ts
const BUCKET_MS = 5 * 60 * 1000;
const groupsByBucket = new Map<number, { minTime: number, values: string[] }>();

valuesToLoad.forEach(val => {
  const time = cachedLoads.getEntityLoadTime(collectionName, field, val);
  const bucketIndex = time === -1 ? -1 : Math.floor(time / BUCKET_MS);
  
  if (!groupsByBucket.has(bucketIndex)) {
    groupsByBucket.set(bucketIndex, { minTime: time, values: [] });
  }
  
  // Track the absolute earliest time in this bucket
  const group = groupsByBucket.get(bucketIndex)!;
  if (time !== -1 && time < group.minTime) {
    group.minTime = time;
  }
  group.values.push(val);
});
```

The system iterates over these buckets, chunks them into batches of up to 30 (Firebase's `in` limit), and executes the queries using the bucket's `minTime` for the `_updatedAt` filter. 

By rounding to the nearest 5-minute bucket, we sacrifice a tiny amount of over-fetching (fetching up to 5 minutes of redundant data) in exchange for keeping the DB reads massively batched.

After the fetch completes, **all IDs in the batch are assigned the exact same `newLoadTime`**. This convergence ensures that these entities group together perfectly in future requests, eliminating fragmentation over time.
