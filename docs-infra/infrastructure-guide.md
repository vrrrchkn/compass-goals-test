# Infrastructure Guide

This document describes the custom infrastructure patterns in repositories generated using `@techgood/angular-schematics` that differ from standard Angular conventions. Understanding these is essential for contributing code correctly.

---

## 1. Entity System

Every Firestore collection in this project is modeled as an **entity** following a strict convention. An entity is a TypeScript interface + ngrx signal store + mock store + mock data.

### 1.1 Entity Model Convention

All entities share reserved system fields:

| Field | Type | Purpose |
|-------|------|---------|
| `__id` | `string` | Primary key (matches Firestore document ID) |
| `_createdAt` | `Timestamp` | Set automatically on creation |
| `_updatedAt` | `Timestamp` | Set automatically on every write |
| `_deleted` | `boolean` | Soft-delete flag — **entities are never hard-deleted** |

Foreign keys use the `__` prefix (e.g. `__ownerId`, `__communityId`). This is a project convention, not an Angular or Firebase one.

**Example** (community.model.ts):
```typescript
export interface Community {
  __id: string;
  _createdAt?: Timestamp;
  _updatedAt?: Timestamp;
  _deleted?: boolean;
  name: string;
  __ownerId: string;
}
```

### 1.2 Entity File Set

Each entity lives in `src/app/core/store/<entity-name>/` and consists of exactly 3 files:

| File | Purpose |
|------|---------|
| `<entity>.model.ts` | TypeScript interface |
| `<entity>.store.ts` | ngrx signal store with `withEntitiesAndDBMethods` |
| `<entity>.mock.ts` | Mock signal store with `withEntitiesForMockDB` + seed data array |

> [!IMPORTANT]
> **Do NOT create entity files manually.** Use the schematic: `ng generate entity <name>`. This registers the entity in several other files (e.g. `app.model.ts` `AnyEntity` union, `firebase.mock.service.ts` DB map). Missing these registrations will cause runtime errors.

### 1.3 Collection Naming

The Firestore collection name is always the **pluralized entity name** and is hardcoded in the store and mock files. Note the convention is simply appending `s` (e.g. `'communitys'`, not `'communities'`). This matches the Firestore collection naming.

### 1.4 Adding a New Entity to `AnyEntity`

When a new entity is generated, it must be added to the union type in `src/app/core/store/app.model.ts`:
```typescript
export type AnyEntity = Session | Community | User | UserContext;
```

And its MockDB store must be registered in `src/app/core/firebase/firebase.mock.service.ts`:
```typescript
readonly DB = {
  'sessions': inject(SessionMockDB),
  'communitys': inject(CommunityMockDB),
  // ... add new entity here
};
```

---

## 2. Soft Deletes

Entities are **never hard-deleted** from Firestore. Instead, `removeEntity` sets `_deleted: true` and `_updatedAt: Timestamp.now()`.

This has several implications:

1. **All queries must filter out deleted entities.** The infrastructure does this automatically:
   - `store.load()` appends `['_deleted', '==', false]` to query params
   - `store.selectEntities()` / `store.selectEntity()` filter out `_deleted === true`
   - `store.count()` appends `['_deleted', '==', false]`

2. **Do NOT add `_deleted == false` to your own queries** — it's already handled. Adding it would create a duplicate composite index requirement in Firestore.

3. **Firestore stream 'removed' events are ambiguous.** A `'removed'` change from `onSnapshot` can mean either:
   - The document was soft-deleted (→ remove from local store)
   - The document no longer matches the query but still exists (→ keep in store)

   The `src/app/core/firebase/cached-listeners.service.ts` handles this by using `entityInQueryResults()` to distinguish the two cases.

---

## 3. Store Data Loading Patterns

There are two ways to fetch data from Firestore into the ngrx signal store:

### 3.1 `store.load()` — One-time Fetch

Fetches entities once using `getEntities()`. Includes delta-loading optimization: after the first load, subsequent loads only fetch documents where `_updatedAt > lastLoadTime`.

```typescript
// In ngOnInit or a container's load method:
await this.communityStore.load(
  [['__ownerId', '==', user.__id]],   // queryParams
  {},                                    // queryOptions
  undefined,                             // loadQueries (nested)
  { loading: this.loadingSignal },       // options
);
```

### 3.2 `store.stream()` — Real-time Listener

Opens a Firestore `onSnapshot` listener that pushes changes to the store in real-time. Managed by `CachedListenersService` which:
- **Caches listeners**: Reuses existing streams for the same query across multiple components
- **Delays disconnect**: Waits 5 seconds after a component is destroyed before closing the stream, allowing navigating between views without re-establishing connections
- **Supports nested `streamQueries`**: Automatically opens child streams when parent entities change (e.g. stream sessions when a community loads)

```typescript
// In a container component:
await this.communityStore.stream(
  [['__ownerId', '==', user.__id]],  // queryParams
  {},                                  // queryOptions
  this.injector,                       // injector (for DestroyRef)
  (community) => [                     // streamQueries (nested)
    new StreamSession(
      this.sessionStore,
      [['__communityId', '==', community.__id]],
      {},
    ),
  ],
  { loading: this.loadingSignal },
);
```

> [!WARNING]
> `store.stream()` requires an `Injector` argument. It uses `DestroyRef` from the calling component to manage the subscription lifecycle. Pass `this.injector` from the component — do NOT use a service-level injector.

### 3.3 Selecting Data from the Store

After loading, data is read from the store using **computed signals**, not by subscribing to the stream output:

```typescript
// Computed signal that reactively filters the store
communities = computed(() => {
  return this.communityStore.selectEntities(
    [['__ownerId', '==', this.currentUser().__id]],
    {},
  );
});
```

The `selectEntities()` method mirrors Firestore query operators (`==`, `!=`, `>`, `<`, `>=`, `<=`, `in`, `not-in`, `array-contains`, `array-contains-any`) and runs them against the local entity map. It always filters out `_deleted === true`.

---

## 4. Batch Writes

Multi-entity operations (e.g. creating a Community + its first Session atomically) use the `BatchWriteService`:

```typescript
await this.batch.batchWrite(async (batchConfig) => {
  await this.communityStore.add(newCommunity, { batchConfig });
  await this.sessionStore.add(newSession, { batchConfig });
}, {
  loading: this.loadingSignal,
  snackBarConfig: {
    successMessage: 'Created community!',
    failureMessage: 'Failed to create community',
    undoOnAction: true,
    config: { duration: 5000 },
  },
});
```

Key behavior:
- All store writes (`add`, `update`, `remove`) accept an optional `batchConfig` parameter
- When `batchConfig` is provided, writes are **deferred** — they queue into the Firestore `WriteBatch` rather than executing immediately
- `batch.commit()` is called automatically by `processBatchWrite`
- Local state is only patched **after** the batch commit succeeds (unless `optimistic: true`)
- The snackbar "Undo" button uses `revertBatch` to reverse the operation

> [!IMPORTANT]
> Inject `BatchWriteService` via the `BATCH_WRITE_SERVICE` injection token, NOT directly. The token is swapped between `BatchWriteDBService` (production) and `BatchWriteMockService` (mock mode) in `app.config.ts`.

---

## 5. MockDB System

The project has a full mock database that runs entirely in-browser using ngrx signal stores + localStorage, with no Firestore dependency.

### 5.1 Enabling MockDB

Set `mockDB: true` in `src/environments/environment.ts`:
```typescript
export const environment = {
  production: false,
  mockDB: true,  // ← enables mock mode
  firebase: { ... },
};
```

When `mockDB` is true, `app.config.ts` swaps out:
- `FirebaseService` → `FirebaseMockService` (via `DATABASE_SERVICE` token)
- `BatchWriteDBService` → `BatchWriteMockService` (via `BATCH_WRITE_SERVICE` token)
- Firebase providers are not loaded at all

### 5.2 How MockDB Works

- Each entity has a `MockDB` signal store (e.g. `CommunityMockDB`) using `withEntitiesForMockDB`
- On init, the store loads from localStorage if data exists, otherwise from the seed array (e.g. `COMMUNITY_DB`)
- All writes are persisted to `localStorage` under key `mockDB_<collectionName>`
- Cross-tab sync uses the `storage` event listener so changes in one tab appear in another
- Simulated latency (`GET_LATENCY_SIMULATION_DELAY = 100ms`, `PUT_LATENCY_SIMULATION_DELAY = 300ms`) mimics real network conditions

### 5.3 MockDB Seed Data

Each `<entity>.mock.ts` exports a seed data array (e.g. `COMMUNITY_DB = [...]`). To add test data, populate this array with entity objects. The mock system uses localStorage as the source of truth once data has been written at least once, so **clear localStorage** if you change seed data and want it to take effect.

---

## 6. Authentication & Access Flow

### 6.1 Auth State

Auth state lives in `src/app/core/store/auth/auth.store.ts`:
- `authStore.afUser` — the Firebase Auth user (uid, email, displayName, photoURL)
- `authStore.user` — a computed signal that looks up the database `User` entity by `afUser.uid`

On app start, `AppComponent.ngOnInit()` calls `authStore.loadAuth()`, which:
1. Subscribes to the Firebase auth state (`db.afUser()`)
2. Performs a blocking `userStore.load()` to ensure the user is in the store before guards run
3. Then sets up a background `userStore.stream()` for real-time updates
4. Creates a new database User if one doesn't exist yet

### 6.2 Access Pipeline (Guards)

Users progress through access states defined in `AccessState`:
```
SUBMIT_INTEREST → WAITING → DONE (+ consented)
```

The guard hierarchy is:

| Guard | Purpose |
|-------|---------|
| `redirectIfAuthenticated` | Public pages (landing, login) — redirects logged-in users away |
| `requireAuth` | Requires login only |
| `requireAdmin` | Requires `user.isAdmin === true` |
| `earlyAccessGuard` | Redirects users past early-access stage to consent |
| `consentGuard` | Redirects already-consented users to home |
| `requireAuthAndConsent` | Main routes — requires full pipeline completion |

> [!NOTE]
> `requireAuthAndConsent` also checks for **admin overrides** — admins can bypass access restrictions on certain paths. This is useful for testing features before granting access to users.

### 6.3 Route Input Binding

The app uses `withComponentInputBinding()` in `app.config.ts`. This means route params and query params are automatically bound to component `input()` signals. **Do NOT manually subscribe to `ActivatedRoute.queryParams`** — use `input()` signals instead.

```typescript
// ✅ Correct: use input() for route params
tab = input<string>('users');

// ❌ Incorrect: subscribing to queryParams
this.route.queryParams.subscribe(params => { ... });
```

---

## 7. Component Structure Conventions

### 7.1 Always Use `ng generate component`

**Do NOT create component files manually.** Always use:
```bash
ng generate component <name>
```
This applies the project's schematics and generates the component with the correct defaults, including the standard comment section headers.

### 7.2 Hierarchical Folder Placement

Component folders must reflect the **component hierarchy** — child components live inside their parent's folder. Do NOT create flat organizational folders like `ui/`, `components/`, `presentational/`, etc.

```
✅ Correct:
src/app/main/home/
  home.component.ts
  community-grid/
    community-grid.component.ts
    community-card/
      community-card.component.ts

❌ Incorrect:
src/app/main/home/
  home.component.ts
  ui/
    community-grid.component.ts
    community-card.component.ts
```

### 7.3 Section Organization

Components follow a standard section order using comment dividers:

```typescript
export class ExampleComponent implements OnInit {
  // --------------- INPUTS AND OUTPUTS ------------------
  // --------------- LOCAL UI STATE ----------------------
  // --------------- COMPUTED DATA -----------------------
  // --------------- EVENT HANDLING ----------------------
  // --------------- OTHER -------------------------------
  // --------------- LOAD AND CLEANUP --------------------
}
```

### 7.4 Imports — No `CommonModule`

**Do NOT import `CommonModule`.** Import only the specific Angular pipes/directives you need (e.g. `AsyncPipe`, `DatePipe`). In Angular 20 with standalone components, structural directives like `@if`/`@for` are built-in and don't require imports.

### 7.5 Signals-First Approach

The codebase uses Angular signals as the primary reactivity model:
- Component state → `signal()` / `WritableSignal`
- Derived state → `computed()`
- Store queries → `computed(() => store.selectEntities(...))`
- Cross-signal dependencies → `linkedSignal()`
- Side effects → `effect()` (in constructor)
- Data loading → async methods in `ngOnInit` (for now; may move to constructor + `effect()`)

**Avoid:**
- `Observable` + `| async` pipe for data that originates from signals (round-tripping through `toObservable` → `| async` is unnecessary)
- `Subject` for local component state (use `signal()` instead)
- `BehaviorSubject` for state management (use the ngrx signal stores)

### 7.6 Dependency Injection

Use `inject()` for all dependency injection. The codebase is transitioning from constructor DI to field-level `inject()`:

```typescript
// ✅ Preferred
private readonly router = inject(Router);
private readonly batch = inject(BATCH_WRITE_SERVICE);

// ❌ Legacy (still present in some files)
constructor(
  private router: Router,
  @Inject(BATCH_WRITE_SERVICE) private batch: BatchWriteService,
) {}
```

### 7.7 SCSS Budget — When to Extract Components

The project enforces a **4KB budget per component stylesheet** (configured in `angular.json`). If you hit this limit, it is a signal that the component is too large and should be refactored into smaller child components. Do NOT try to work around the budget by inlining styles or compressing CSS — instead, extract logical sub-sections into their own components with their own stylesheets. This also improves readability and maintainability.

---

## 8. Custom Schematics

The project uses `@tech4good/angular-schematics` for code generation. Key schematics:

| Command | What it generates |
|---------|-------------------|
| `ng generate entity <name>` | Model + Store + MockDB + seed data array, registers in `AnyEntity` union and `FirebaseMockService.DB` |
| `ng generate component <name>` | Standard Angular component with the project's section layout and comment headers |

> [!CAUTION]
> **Always use `ng generate` for both entities AND components.** Creating files manually will miss schematics defaults (section headers, registrations) and cause inconsistencies.

---

## 9. Pre-generating Entity IDs with `db.createId()`

When creating related entities in a single batch write (e.g. a Community and its first Session), you need to know the ID of the parent entity before it's saved to the database. Use `db.createId()` to generate a Firestore-compatible ID upfront:

```typescript
await this.batch.batchWrite(async (batchConfig) => {
  // Pre-generate the community ID so the session can reference it
  const communityId = this.db.createId();

  await this.communityStore.add(
    { __id: communityId, name: 'My Community', __ownerId: user.__id },
    { batchConfig },
  );
  await this.sessionStore.add(
    { __communityId: communityId, __ownerId: user.__id, name: 'Session 1' },
    { batchConfig },
  );
}, { ... });
```

If an `__id` is not provided to `store.add()`, one is generated automatically. But when you need to reference the ID in a related entity within the same batch, you must pre-generate it.
