# @tech4good/angular-schematics Querying Strategy

This document provides a high-level overview of the @tech4good/angular-schematics framework's querying strategy. It is designed to help developers and AI agents think through the best approach for fetching, streaming, and managing database state for highly collaborative systems.

## 1. Designing Collaborative Systems (The Big Picture)

### Architectural Overview
The query system is built on a clean, layered architecture:

```mermaid
graph TD
    Component[Angular Component] -->|Calls load/stream| Store[NgRx Signal Store Feature]
    Store -->|Delegates streaming| CachedListeners[CachedListenersService]
    Store -->|Fetches one-shot data| Database[DatabaseService / Firestore]
    CachedListeners -->|Creates connections| Database
    CachedListeners -->|Patches state| Store
```

When building an app where multiple users interact at the same time (like a chat app, a shared document, or a live auction), you constantly face a trade-off between **Data Freshness** (how quickly users see updates) and **System Load** (how much stress you put on the network and database).

- **Data Freshness (Streaming)** means keeping a permanent, open connection to the database (a websocket) so updates are pushed to the user instantly. It feels magical, but it is expensive and drains resources.
- **System Load (Loading)** means asking the database for data only once. It is cheap and efficient, but the user won't see new updates until they ask again.

### The Core Philosophy: Stream the Active State, Load the Context
The golden rule is to only use a real-time stream for data that is actively changing and critical to the user's immediate actions (e.g., incoming chat messages, a live auction bid). For everything else—like historical posts, user profiles, or configuration settings—you should load the data once and rely on alternative strategies to keep it reasonably fresh.

### Strategies for "Fresh" Loading
If you don't stream, how do users get updates? Here are common, highly efficient patterns:
1. **Polling**: Automatically run a `load` query every 5 to 10 seconds. *(Note: This is only viable if you have a highly optimized delta-fetching loading strategy—which our framework implements and describes further below!)*
2. **Event-Based Refetches**: Trigger a `load` when the user clicks "Load More", pulls-to-refresh on mobile, or when they switch tabs back to your app.
3. **Lightweight "New Items" Streams**: Instead of streaming an entire list of 500 documents, stream just *one* piece of data. 
   - *Metadata Document*: Stream a single document that just holds a `lastUpdatedAt` timestamp. When the timestamp changes, show a button saying "New updates available!"
   - *Limit(1) Stream*: Stream the single newest item in a list (e.g., `limit(1)` sorted by date). When it changes, trigger a notification. *(Note: A limit(1) stream only tells you that a new item exists, not how many there are. To show "5 new posts", you would typically trigger an efficient `COUNT()` aggregate query on the database, or use a Metadata Document that explicitly tracks the `unreadCount`.)*

### Combining Strategies in Practice
In a real application, you rarely use just one of these strategies. You combine them to create an experience that *feels* completely real-time while remaining highly efficient on the backend:

**Example 1: A Social Media Feed (e.g., Twitter/X)**
- **Event-Based Refetching**: The user opens the app, loading the first 20 posts. When they scroll to the bottom, an event triggers loading the next 20. 
- **Lightweight Stream**: A `limit(1)` stream listens for new posts by people they follow. When it triggers, instead of disrupting the user's reading by forcibly injecting the post, the app shows a pill at the top: *"↑ New Posts Available"*. Clicking the pill triggers an **Event-Based Refetch** to load the missing posts.
- **Polling (Background Refresh)**: The app might quietly poll every 10 seconds for updates purely on the posts *currently visible* on the screen. Because of delta-fetching, this is extremely cheap and allows "Like" and "Comment" counts to tick up organically while the user is reading.

**Example 2: A Team Messaging App (e.g., Slack)**
- **Stream the Active State**: The currently open chat channel is fully streamed. When someone types, you see the message and typing indicators instantly.
- **Lightweight Stream**: The app doesn't stream the message history for the 50 *other* channels the user is in. Instead, it streams a single `UserMetadata` document containing a `lastMentionedAt` timestamp or an `unreadCount`.
- **Polling / Event-Based Refetches**: When that metadata document changes, or when the user switches tabs back to the app, it triggers a `load` query to fetch the updated channel list and populate the unread badge counts in the sidebar.
   
*(Note: For ultra-fast, millisecond-level collaboration like live typing indicators or 60fps live mouse cursors, even databases like Firebase are too slow. For those, use dedicated CRDT/WebSocket backends like Yjs).*

### The Relational Problem: Joins in NoSQL
In NoSQL databases (like Firebase), there are no "Joins" like in SQL. If you load a list of 30 Posts, and you need to show the Author's Name next to each post, a naive implementation would make 30 additional network queries to fetch those 30 authors individually. This is called the **N+1 Problem** and causes massive performance bottlenecks.

In our framework, there are two primary ways to handle this:

#### 1. Relying on the Nested Query Optimizer (The Default)
Our framework's custom query syntax natively supports "Nested Queries" (described in the next section). When you declare a nested query, our framework automatically intercepts all the N+1 requests, deduplicates them, and batches them together into highly efficient `in` queries (up to 30 items at a time). 
- **When to use it**: This should be your default approach. It keeps your database normalized (no duplicate data to keep in sync) while avoiding the network performance penalty of the N+1 problem.
- **Limitations**:
  - *Query Constraints*: Because the optimizer works by extracting IDs and injecting them into a batched `in` clause, it only works for simple one-to-one or one-to-many direct ID lookups (e.g. `['authorId', '==', id]` becomes `['authorId', 'in', [id1, id2, id3...]]`). It cannot handle complex nested queries involving multiple conditions, ranges, or inequalities.
  - *Waterfall Latency*: The parent query must completely finish downloading before the optimizer can extract the IDs and initiate the nested query. This "waterfall" effect slightly increases the initial load time compared to a denormalized document that returns all the data in a single round-trip.
  - *Batch Limits*: Firestore limits `in` queries to 30 items. While our framework automatically chunks larger arrays into multiple batches, querying 300 nested items will still result in 10 separate network requests.

#### 2. Denormalization (For Filtering and Scale)
While our optimizer fixes the network bottleneck, it doesn't solve database limitations. For example, if you want to run a database query to *"fetch all Posts where the Author's Name starts with 'D'"*, you can't do that with nested queries because Firestore cannot filter by a field that isn't on the Post document itself.
- **When to use it**: If you need to **filter or sort** a list based on a joined field, or if the joined data is permanently fixed, you must use **Denormalization**. This means copying the `authorName` directly onto the `Post` document when it is created. It allows for complex filtering, but requires you to write a backend trigger to keep the copied data synced if the original author changes their name.
---

## 2. The Custom Query Syntax

To help manage these complexities, our framework uses a custom query syntax. This custom syntax acts as an abstraction layer between our app and the database. By using our syntax instead of raw database commands, our framework can automatically apply powerful optimizations behind the scenes.

Crucially, this abstraction also gives us options in the future for **swapping out the backend** while still making it stream well. As our needs grow, we can migrate to backends that natively excel at streaming "joined" relational data without rewriting our UI code. For example:
- **Supabase**: Leverages PostgreSQL with Realtime extensions to stream joined data natively.
- **Firebase SQL Connect / Data Connect**: Allows writing GraphQL/SQL-like relational queries backed by Cloud SQL.
- **Firestore Enterprise**: Offers higher limits and advanced streaming capabilities for enterprise-scale collaboration.

A query in our framework consists of three parts:

1. **`queryParams`**: How you filter the data. This is an array of conditions. 
   - Example: `[['__userId', '==', 'user123'], ['status', '==', 'active']]`
2. **`queryOptions`**: How you organize the results (sorting, limiting).
   - Example: `{ limit: 20, orderBy: ['createdAt', 'desc'] }`
3. **Nested Queries**: This is a special feature of our framework. It allows you to declare follow-up queries that depend on the data you just retrieved. 
   - Example: "Get me the top 20 Posts. Then, for each Post, use its `authorId` to get the Author's profile."
   - **Code Example**:
     ```typescript
     load(
       [['status', '==', 'published']], // queryParams
       { limit: 20 },                   // queryOptions
       (post) => [                      // nested queries
         new EntityLoadQuery(usersStore, [['__id', '==', post.authorId]])
       ]
     )
     ```

---

## 3. How We Use `load()` (One-Shot Context)

You should use `load()` by default for almost everything. Our framework heavily optimizes `load()` so that every container component can simply ask for the data it needs without worrying about destroying performance. 

Our optimizations focus on two things:

**1. Solving the N+1 Problem (Grouping via `optimize`)**
When you use our Nested Query syntax (e.g., loading 30 Posts, and asking for their 30 Authors), making 30 separate network requests would be slow. 
Our framework intercepts these nested queries, looks for patterns, and groups them together. Instead of asking for 30 individual authors, it combines them into a single, massive query: "Give me the authors whose ID is in this list of 30 IDs."

**2. Stopping Duplicate Fetching (`lastLoadTime`)**
If Component A loads a User Profile, and later Component B asks for the exact same User Profile, we shouldn't waste network data downloading it again. 
Our framework tracks a `lastLoadTime` for queries. When a component asks to `load()` data, the framework modifies the query behind the scenes to say: *"Only give me documents that have been updated since this exact `lastLoadTime`."* If nothing changed, the network payload is basically zero.

Crucially, **for simple `==` and `in` queries, we optimize `lastLoadTime` at the individual entity level**. This means if you load a batch of 30 authors, the framework remembers the exact timestamp *for each specific author*. If you later load a new feed containing 10 authors you've already seen and 5 new ones, the framework is smart enough to only fetch the updates for the 10 known authors and full data for the 5 new ones, merging them perfectly. *(Note: To prevent the system from breaking the 15 authors into 15 separate network requests if they all have slightly different load times, the framework uses a time-bucketing strategy. It rounds timestamps into 5-minute intervals, effectively balancing the tradeoff between over-fetching a few minutes of data vs firing too many queries).*

**For complex queries** (e.g., those using inequality operators like `<`, `>`, or those with `queryOptions` like `limit` and `orderBy`), it is impossible to optimize at the individual entity level. For these, we track the `lastLoadTime` for the *exact query string*. This means if you run a complex query for the first time, it will fetch all matching entities—even if some of those specific entities were already previously loaded into the cache by a different query.

> **Deep Dive**: See [Load System Architecture](./load-system-architecture.md) for code-level details on how we chunk and track time.

---

## 4. How We Use `stream()` (Real-Time Collaboration)

`stream()` sets up a persistent websocket to the database. Whenever the data changes on the server, the new data is instantly pushed to the client.

Because maintaining websockets is expensive, our framework manages a **Listener Pool**. If Component A and Component B both ask to stream the same chat room, the framework only opens *one* connection to the database and shares the data between them.

**Warning: The Dangers of Nested Streaming**
Our framework allows you to use the Nested Query syntax with `stream()`. For example, you can stream a list of Projects, and automatically stream the real-time presence (online/offline status) of every project owner.

However, Firebase has strict limits. If you have more than ~100 active listeners, your app's performance will severely degrade and connections will freeze. If you stream 30 projects and open 30 nested streams for their owners, you will hit this limit almost immediately.

To prevent hitting this limit, the framework attempts to group nested streams into chunks of 30 using an `in` query, just like it does for `load()`. But because streaming connections are permanent, grouping them creates two problems that our framework attempts to address:

**Problem A: Deduplication Failures**
Imagine two components on the screen. 
- Component A needs to stream User 1 and User 2. It groups them: `['__id', 'in', ['user1', 'user2']]`.
- Component B needs to stream User 2 and User 3. It groups them: `['__id', 'in', ['user2', 'user3']]`.

Because the grouped arrays are different, the framework doesn't realize they share `user2`. It opens two separate database listeners, forcing the client to download and stream `user2` twice. This destroys efficiency.

**Problem B: Listener Teardown Churn**
Imagine you are streaming a feed of 30 posts, and you grouped their authors into a single listener: `['__id', 'in', ['user1', 'user2', ... 'user30']]`.
Suddenly, `user2` deletes their post. It disappears from the screen. We no longer need to stream `user2`'s profile.

Because they are grouped into a single websocket, we cannot simply "unsubscribe" from `user2`. To stop streaming `user2`, we must destroy the entire websocket for all 30 users, and instantly build a brand new websocket for the remaining 29 users (`['__id', 'in', ['user1', 'user3', ... 'user30']]`). During the fraction of a second where we tear down and rebuild the socket, we might miss real-time updates for the other 29 users, causing data gaps or UI flickering.

### The Global Multiplexer Solution
*(Note: This multiplexing strategy only works for simple `==` and `in` nested queries. Because of the extreme complexity of managing listener chunks, nested streams are strictly prohibited from using complex conditions, inequality operators, or `queryOptions` like limits.)*

To solve these problems, the framework uses a complex **Global Multiplexer with Smart Lazy Batching**. It untangles the nested streams so that components ask for individual IDs, but behind the scenes, the multiplexer tracks all active IDs and smartly manages the listeners:
- **Smart Additions**: When a new entity is added, it doesn't destroy and rebuild a grouped listener. Instead, it creates a lightweight single-entity listener.
- **Lazy Deletions**: When an entity is removed, it doesn't tear down the batch (to avoid Problem B). It orphans the ID and allows its incoming data to continue flowing into the central data store. Because each UI component is responsible for selecting only the specific data it needs from the store, this orphaned data is safely ignored by the UI—it just means we temporarily over-fetch a small amount of data in the background until the batch is repacked.
- **Empty Listener Cleanup**: If every single ID inside a grouped listener is eventually orphaned (meaning the listener has 0 active IDs left), the framework immediately tears down and removes the websocket to free up connections.
- **Smart Repacking**: Once single listeners pile up or a specific batch accumulates too many orphans, it triggers a mathematically optimized repack. It calculates exactly which batches have empty slots and carefully merges single listeners into them, strictly minimizing the number of websockets that need to be torn down and rebuilt.

If you have a complex scenario that doesn't fit these rules, you must either denormalize the data into the parent document, or use `load()` instead.

> **Deep Dive**: See [Stream System Architecture](./stream-system-architecture.md) for code-level details on the Global Multiplexer and listener teardown logic.
