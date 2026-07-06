/**
 * Test suite for the core query system in app.store.ts.
 *
 * Tests are organized into three groups:
 * 1. Pure function tests: selectEntities(), entityInQueryResults()
 * 2. Query class tests: EntityLoadQuery.areBatchableEqualityQueries(), EntityLoadQuery.optimize(),
 *    EntityStreamQuery.areBatchableEqualityQueries(), EntityStreamQuery.optimize()
 * 3. Integration tests: processLoadQueries() end-to-end with mock stores
 *
 * Tests marked with [OPTIMIZATION] are expected to fail until the optimize()
 * methods are re-enabled (Phase 3). They document the intended batching behavior.
 */
import {
  selectEntities,
  entityInQueryResults,
  EntityLoadQuery,
  EntityStreamQuery,
  processLoadQueries,
} from './app.store';
import { Timestamp } from '@angular/fire/firestore';

// ---------------------------------------------------------------------------
// Helpers: create minimal mock entities with required metadata fields
// ---------------------------------------------------------------------------

/**
 * Creates a minimal entity with the required __id, _deleted, and _updatedAt fields.
 * Additional fields can be passed as overrides.
 */
function createEntity(
  id: string,
  overrides: Record<string, any> = {},
): { __id: string } & Record<string, any> {
  return {
    __id: id,
    _deleted: false,
    _createdAt: Timestamp.now(),
    _updatedAt: Timestamp.now(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. selectEntities() — local store filtering
// ---------------------------------------------------------------------------
describe('selectEntities', () => {
  // Build a reusable entityMap for these tests
  const entityMap: Record<string, any> = {
    u1: createEntity('u1', { name: 'Alice', age: 30, tags: ['admin', 'editor'] }),
    u2: createEntity('u2', { name: 'Bob', age: 25, tags: ['viewer'] }),
    u3: createEntity('u3', { name: 'Charlie', age: 35, tags: ['admin'] }),
    u4: createEntity('u4', { name: 'Deleted', age: 40, _deleted: true }),
    u5: createEntity('u5', { name: 'Eve', age: 28, tags: ['editor', 'viewer'] }),
  };

  it('should return all non-deleted entities when no filters are provided', () => {
    const result = selectEntities(entityMap, [], {});
    expect(result).toHaveLength(4);
    expect(result.map((e) => e.__id).sort()).toEqual(['u1', 'u2', 'u3', 'u5']);
  });

  it('should filter out deleted entities', () => {
    const result = selectEntities(entityMap, [], {});
    expect(result.find((e) => e.__id === 'u4')).toBeUndefined();
  });

  // --- Equality filters ---

  it('should filter by equality (==) on a field', () => {
    const result = selectEntities(entityMap, [['name', '==', 'Alice']], {});
    expect(result).toHaveLength(1);
    expect(result[0].__id).toBe('u1');
  });

  it('should filter by inequality (!=) on a field', () => {
    const result = selectEntities(entityMap, [['name', '!=', 'Alice']], {});
    expect(result).toHaveLength(3);
    expect(result.find((e) => e.name === 'Alice')).toBeUndefined();
  });

  // --- Comparison filters ---

  it('should filter by greater-than (>) comparison', () => {
    const result = selectEntities(entityMap, [['age', '>', 28]], {});
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.__id).sort()).toEqual(['u1', 'u3']);
  });

  it('should filter by greater-than-or-equal (>=) comparison', () => {
    const result = selectEntities(entityMap, [['age', '>=', 28]], {});
    expect(result).toHaveLength(3);
    expect(result.map((e) => e.__id).sort()).toEqual(['u1', 'u3', 'u5']);
  });

  it('should filter by less-than (<) comparison', () => {
    const result = selectEntities(entityMap, [['age', '<', 28]], {});
    expect(result).toHaveLength(1);
    expect(result[0].__id).toBe('u2');
  });

  it('should filter by less-than-or-equal (<=) comparison', () => {
    const result = selectEntities(entityMap, [['age', '<=', 28]], {});
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.__id).sort()).toEqual(['u2', 'u5']);
  });

  // --- Array filters ---

  it('should filter by array-contains', () => {
    const result = selectEntities(entityMap, [['tags', 'array-contains', 'admin']], {});
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.__id).sort()).toEqual(['u1', 'u3']);
  });

  it('should filter by array-contains-any', () => {
    const result = selectEntities(
      entityMap,
      [['tags', 'array-contains-any', ['admin', 'viewer']]],
      {},
    );
    expect(result).toHaveLength(4);
  });

  // --- 'in' and 'not-in' filters ---

  it('should filter by in operator', () => {
    const result = selectEntities(entityMap, [['name', 'in', ['Alice', 'Bob']]], {});
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.__id).sort()).toEqual(['u1', 'u2']);
  });

  it('should filter by not-in operator', () => {
    const result = selectEntities(entityMap, [['name', 'not-in', ['Alice', 'Bob']]], {});
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.__id).sort()).toEqual(['u3', 'u5']);
  });

  it('should pass all entities through for non-__id in query with empty values', () => {
    // When 'in' is used on a non-__id field with an empty array, Firestore
    // semantically returns nothing, but selectEntities treats empty 'in' arrays
    // as a vacuously true filter (no values to exclude). The empty-in guard is
    // handled at the processLoadQueries level, not in selectEntities.
    const result = selectEntities(entityMap, [['name', 'in', []]], {});
    expect(result).toHaveLength(4);
  });

  // --- __id-specific optimized path ---

  it('should use optimized path for single __id == query', () => {
    const result = selectEntities(entityMap, [['__id', '==', 'u1']], {});
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Alice');
  });

  it('should fall through to full scan for __id == with non-existent id', () => {
    // When __id == 'nonexistent' doesn't find a match in the entityMap,
    // the optimized path condition fails (entity is undefined) and it falls
    // through to the general filter. The general filter then returns all
    // non-deleted entities because the __id == filter is skipped in the
    // general processing section (it was already handled by the optimized path).
    const result = selectEntities(entityMap, [['__id', '==', 'nonexistent']], {});
    expect(result).toHaveLength(4);
  });

  it('should return empty for two contradictory __id == queries', () => {
    const result = selectEntities(
      entityMap,
      [
        ['__id', '==', 'u1'],
        ['__id', '==', 'u2'],
      ],
      {},
    );
    expect(result).toHaveLength(0);
  });

  it('should use optimized path for __id in query', () => {
    const result = selectEntities(entityMap, [['__id', 'in', ['u1', 'u3']]], {});
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.__id).sort()).toEqual(['u1', 'u3']);
  });

  it('should filter out deleted entities in __id in query', () => {
    const result = selectEntities(entityMap, [['__id', 'in', ['u1', 'u4']]], {});
    // u4 is deleted, so only u1 should be returned
    expect(result).toHaveLength(1);
    expect(result[0].__id).toBe('u1');
  });

  // --- Multiple combined filters ---

  it('should apply multiple filters conjunctively (AND)', () => {
    const result = selectEntities(
      entityMap,
      [
        ['age', '>=', 25],
        ['tags', 'array-contains', 'admin'],
      ],
      {},
    );
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.__id).sort()).toEqual(['u1', 'u3']);
  });

  // --- Undefined value handling ---

  it('should ignore query params with undefined values', () => {
    const result = selectEntities(entityMap, [['name', '==', undefined]], {});
    // Should return all non-deleted since undefined params are ignored
    expect(result).toHaveLength(4);
  });

  // --- QueryOptions: orderBy ---

  it('should sort results by orderBy ascending', () => {
    const result = selectEntities(entityMap, [], { orderBy: [['age', 'asc']] });
    expect(result.map((e) => e.__id)).toEqual(['u2', 'u5', 'u1', 'u3']);
  });

  it('should sort results by orderBy descending', () => {
    const result = selectEntities(entityMap, [], { orderBy: [['age', 'desc']] });
    expect(result.map((e) => e.__id)).toEqual(['u3', 'u1', 'u5', 'u2']);
  });

  it('should filter out entities missing the orderBy field', () => {
    // Create an entityMap where one entity is missing the 'age' field
    const mapWithMissing = {
      ...entityMap,
      u6: createEntity('u6', { name: 'NoAge' }), // no 'age' field
    };
    const result = selectEntities(mapWithMissing, [], { orderBy: [['age', 'asc']] });
    // u6 should be excluded because it lacks the 'age' field
    expect(result.find((e) => e['__id'] === 'u6')).toBeUndefined();
  });

  // --- QueryOptions: limit ---

  it('should respect the limit option', () => {
    const result = selectEntities(entityMap, [], {
      orderBy: [['age', 'asc']],
      limit: 2,
    });
    expect(result).toHaveLength(2);
    expect(result[0].__id).toBe('u2'); // youngest
    expect(result[1].__id).toBe('u5');
  });

  // --- QueryOptions: pagination cursors ---

  it('should apply startAt cursor', () => {
    const result = selectEntities(entityMap, [], {
      orderBy: [['age', 'asc']],
      startAt: '30',
    });
    expect(result.map((e) => e.__id)).toEqual(['u1', 'u3']);
  });

  it('should apply startAfter cursor', () => {
    const result = selectEntities(entityMap, [], {
      orderBy: [['age', 'asc']],
      startAfter: '28',
    });
    // Should exclude age 28 (u5), include 30 (u1) and 35 (u3)
    expect(result.map((e) => e.__id)).toEqual(['u1', 'u3']);
  });
});

// ---------------------------------------------------------------------------
// 2. entityInQueryResults() — single entity filter check
// ---------------------------------------------------------------------------
describe('entityInQueryResults', () => {
  const entity = createEntity('e1', {
    name: 'TestUser',
    status: 'active',
    score: 85,
    tags: ['a', 'b'],
  });

  it('should return true when entity satisfies all equality query params', () => {
    expect(
      entityInQueryResults(entity, [['name', '==', 'TestUser']], {}),
    ).toBe(true);
  });

  it('should return false when entity fails an equality check', () => {
    expect(
      entityInQueryResults(entity, [['name', '==', 'OtherUser']], {}),
    ).toBe(false);
  });

  it('should handle in queries correctly', () => {
    expect(
      entityInQueryResults(entity, [['status', 'in', ['active', 'paused']]], {}),
    ).toBe(true);
    expect(
      entityInQueryResults(entity, [['status', 'in', ['paused', 'archived']]], {}),
    ).toBe(false);
  });

  it('should handle not-in queries correctly', () => {
    expect(
      entityInQueryResults(entity, [['status', 'not-in', ['paused', 'archived']]], {}),
    ).toBe(true);
    expect(
      entityInQueryResults(entity, [['status', 'not-in', ['active', 'archived']]], {}),
    ).toBe(false);
  });

  it('should handle array-contains correctly', () => {
    expect(
      entityInQueryResults(entity, [['tags', 'array-contains', 'a']], {}),
    ).toBe(true);
    expect(
      entityInQueryResults(entity, [['tags', 'array-contains', 'z']], {}),
    ).toBe(false);
  });

  it('should handle comparison operators', () => {
    expect(entityInQueryResults(entity, [['score', '>', 80]], {})).toBe(true);
    expect(entityInQueryResults(entity, [['score', '>', 90]], {})).toBe(false);
    expect(entityInQueryResults(entity, [['score', '>=', 85]], {})).toBe(true);
    expect(entityInQueryResults(entity, [['score', '<', 90]], {})).toBe(true);
    expect(entityInQueryResults(entity, [['score', '<=', 85]], {})).toBe(true);
  });

  it('should ignore undefined query param values', () => {
    expect(
      entityInQueryResults(entity, [['name', '==', undefined]], {}),
    ).toBe(true);
  });

  it('should handle queryOptions cursor checks', () => {
    expect(
      entityInQueryResults(entity, [], { orderBy: 'score', startAt: '80' }),
    ).toBe(true);
    expect(
      entityInQueryResults(entity, [], { orderBy: 'score', startAt: '90' }),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. EntityLoadQuery — static methods
// ---------------------------------------------------------------------------
describe('EntityLoadQuery', () => {
  /**
   * Helper to create a minimal EntityLoadQuery with the required fields.
   * The `store` parameter is a mock that won't actually be called by static methods.
   */
  function createLoadQuery(
    field: string,
    operator: string,
    value: any,
    collection = 'users',
  ): EntityLoadQuery<any> {
    return new EntityLoadQuery(
      collection,
      {} as any, // mock store — static methods don't use it
      [[field, operator, value]],
      {},
    );
  }

  describe('areBatchableEqualityQueries', () => {
    it('should return true for a set of single-param equality queries on the same field', () => {
      const queries = [
        createLoadQuery('__userId', '==', 'a'),
        createLoadQuery('__userId', '==', 'b'),
        createLoadQuery('__userId', '==', 'c'),
      ];
      expect(EntityLoadQuery.areBatchableEqualityQueries(queries)).toBe(true);
    });

    it('should return false for empty queries', () => {
      expect(EntityLoadQuery.areBatchableEqualityQueries([])).toBe(false);
    });

    it('should return false if queries use different operators', () => {
      const queries = [
        createLoadQuery('__userId', '==', 'a'),
        createLoadQuery('__userId', '>', 'b'),
      ];
      expect(EntityLoadQuery.areBatchableEqualityQueries(queries)).toBe(false);
    });

    it('should return false if queries target different fields', () => {
      const queries = [
        createLoadQuery('__userId', '==', 'a'),
        createLoadQuery('__communityId', '==', 'b'),
      ];
      expect(EntityLoadQuery.areBatchableEqualityQueries(queries)).toBe(false);
    });

    it('should return false if any query has multiple queryParams', () => {
      const multiParamQuery = new EntityLoadQuery(
        'users',
        {} as any,
        [
          ['__userId', '==', 'a'],
          ['status', '==', 'active'],
        ],
        {},
      );
      const queries = [createLoadQuery('__userId', '==', 'b'), multiParamQuery];
      expect(EntityLoadQuery.areBatchableEqualityQueries(queries)).toBe(false);
    });
  });

  describe('optimize', () => {
    it('should return non-equality queries unchanged', () => {
      const queries = [
        createLoadQuery('age', '>', 25),
        createLoadQuery('age', '>', 30),
      ];
      const result = EntityLoadQuery.optimize(queries);
      expect(result).toHaveLength(2);
    });

    /**
     * [OPTIMIZATION] This test verifies the core batching behavior.
     * It is expected to fail while optimize() is disabled (returns queries early).
     * Once the early `return queries;` is removed, this should pass.
     */
    it('[OPTIMIZATION] should batch equality queries into a single in query', () => {
      const queries = [
        createLoadQuery('__userId', '==', 'a'),
        createLoadQuery('__userId', '==', 'b'),
        createLoadQuery('__userId', '==', 'c'),
      ];
      const result = EntityLoadQuery.optimize(queries);

      // When optimization is enabled:
      // 3 equality queries -> 1 'in' query with values ['a', 'b', 'c']
      expect(result).toHaveLength(1);
      expect(result[0].queryParams[0][0]).toBe('__userId');
      expect(result[0].queryParams[0][1]).toBe('in');
      expect(result[0].queryParams[0][2]).toEqual(['a', 'b', 'c']);
    });

    it('should not batch equality queries if they contain queryOptions', () => {
      const queries = [
        new EntityLoadQuery('users', {} as any, [['__userId', '==', 'a']], { limit: 1 }),
        new EntityLoadQuery('users', {} as any, [['__userId', '==', 'b']], { limit: 1 }),
      ];
      const result = EntityLoadQuery.optimize(queries);

      // Should return the original queries untouched because queryOptions are present
      expect(result).toHaveLength(2);
      expect(result[0].queryOptions).toEqual({ limit: 1 });
      expect(result[1].queryOptions).toEqual({ limit: 1 });
    });

    /**
     * [OPTIMIZATION] Verifies that EntityLoadQuery.optimize bundles ALL IDs into a single query.
     * The actual 30-item chunking for Firestore limits is now handled internally by `load()`.
     */
    it('[OPTIMIZATION] should bundle equality queries into a single in query without chunking', () => {
      // Create 65 equality queries
      const queries = Array.from({ length: 65 }, (_, i) =>
        createLoadQuery('__userId', '==', `user_${i}`),
      );
      const result = EntityLoadQuery.optimize(queries);

      // Should return exactly 1 query containing all 65 IDs
      expect(result).toHaveLength(1);
      expect(result[0].queryParams[0][2]).toHaveLength(65);
    });

    /**
     * [OPTIMIZATION] A single equality query should still be batched into
     * an 'in' query with a single value (for consistency).
     */
    it('[OPTIMIZATION] should batch a single equality query into an in query', () => {
      const queries = [createLoadQuery('__userId', '==', 'only_one')];
      const result = EntityLoadQuery.optimize(queries);

      expect(result).toHaveLength(1);
      expect(result[0].queryParams[0][1]).toBe('in');
      expect(result[0].queryParams[0][2]).toEqual(['only_one']);
    });

    /**
     * [OPTIMIZATION] Verify that the optimized query preserves the collection
     * name and store reference from the original queries.
     */
    it('[OPTIMIZATION] should preserve collection and store from original queries', () => {
      const mockStore = { id: 'mock-user-store' };
      const query = new EntityLoadQuery(
        'userContexts',
        mockStore as any,
        [['__userId', '==', 'a']],
        {},
      );
      const result = EntityLoadQuery.optimize([query]);

      expect(result[0].collection).toBe('userContexts');
      expect(result[0].store).toBe(mockStore);
    });
  });
});

// ---------------------------------------------------------------------------
// 4. EntityStreamQuery — static methods (mirrors EntityLoadQuery)
// ---------------------------------------------------------------------------
describe('EntityStreamQuery', () => {
  function createStreamQuery(
    field: string,
    operator: string,
    value: any,
    collection = 'users',
  ): EntityStreamQuery<any> {
    return new EntityStreamQuery(
      collection,
      {} as any,
      [[field, operator, value]],
      {},
    );
  }

  describe('areBatchableEqualityQueries', () => {
    it('should return true for equality queries on the same field', () => {
      const queries = [
        createStreamQuery('__userId', '==', 'x'),
        createStreamQuery('__userId', '==', 'y'),
      ];
      expect(EntityStreamQuery.areBatchableEqualityQueries(queries)).toBe(true);
    });

    it('should return false for empty queries', () => {
      expect(EntityStreamQuery.areBatchableEqualityQueries([])).toBe(false);
    });

    it('should return false for mixed operators', () => {
      const queries = [
        createStreamQuery('__userId', '==', 'x'),
        createStreamQuery('__userId', '!=', 'y'),
      ];
      expect(EntityStreamQuery.areBatchableEqualityQueries(queries)).toBe(false);
    });

    it('should return false for different fields', () => {
      const queries = [
        createStreamQuery('__userId', '==', 'x'),
        createStreamQuery('__communityId', '==', 'y'),
      ];
      expect(EntityStreamQuery.areBatchableEqualityQueries(queries)).toBe(false);
    });
  });

  describe('optimize', () => {
    it('should return non-equality queries unchanged', () => {
      const queries = [
        createStreamQuery('score', '>=', 50),
        createStreamQuery('score', '>=', 75),
      ];
      const result = EntityStreamQuery.optimize(queries);
      expect(result).toHaveLength(2);
    });

    /**
     * [OPTIMIZATION] Core stream batching test.
     * Mirrors the EntityLoadQuery test — expected to fail while disabled.
     */
    it('[OPTIMIZATION] should batch equality queries into a single in query', () => {
      const queries = [
        createStreamQuery('__userId', '==', 'a'),
        createStreamQuery('__userId', '==', 'b'),
        createStreamQuery('__userId', '==', 'c'),
      ];
      const result = EntityStreamQuery.optimize(queries);

      expect(result).toHaveLength(1);
      expect(result[0].queryParams[0][0]).toBe('__userId');
      expect(result[0].queryParams[0][1]).toBe('in');
      expect(result[0].queryParams[0][2]).toEqual(['a', 'b', 'c']);
    });

    it('should not batch stream equality queries if they contain queryOptions', () => {
      const queries = [
        new EntityStreamQuery('users', {} as any, [['__userId', '==', 'a']], { limit: 5 }),
        new EntityStreamQuery('users', {} as any, [['__userId', '==', 'b']], { limit: 5 }),
      ];
      const result = EntityStreamQuery.optimize(queries);

      expect(result).toHaveLength(2);
      expect(result[0].queryOptions).toEqual({ limit: 5 });
      expect(result[1].queryOptions).toEqual({ limit: 5 });
    });

    /**
     * [OPTIMIZATION] Stream equality queries should collapse completely to allow multiplexer chunking.
     */
    it('[OPTIMIZATION] should collapse all stream equality queries into a single in query', () => {
      const queries = Array.from({ length: 45 }, (_, i) =>
        createStreamQuery('__communityId', '==', `comm_${i}`),
      );
      const result = EntityStreamQuery.optimize(queries);

      expect(result).toHaveLength(1);
      expect(result[0].queryParams[0][2]).toHaveLength(45);
    });

    /**
     * [OPTIMIZATION] Verify that the optimized stream query preserves metadata.
     */
    it('[OPTIMIZATION] should preserve collection and store from original stream queries', () => {
      const mockStore = { id: 'mock-context-store' };
      const query = new EntityStreamQuery(
        'userContexts',
        mockStore as any,
        [['__userId', '==', 'a']],
        {},
      );
      const result = EntityStreamQuery.optimize([query]);

      expect(result[0].collection).toBe('userContexts');
      expect(result[0].store).toBe(mockStore);
    });
  });
});

// ---------------------------------------------------------------------------
// 5. processLoadQueries() — integration with mock stores
// ---------------------------------------------------------------------------
describe('processLoadQueries', () => {
  it('should do nothing when entities array is empty', async () => {
    const loadQueriesFn = jest.fn();
    await processLoadQueries([], loadQueriesFn);
    // loadQueries function should never be called for an empty entity list
    expect(loadQueriesFn).not.toHaveBeenCalled();
  });

  it('should batch equality queries and invoke store.load once per batch', async () => {
    // Track how many times load() is called on the mock store
    const loadSpy = jest.fn().mockResolvedValue(undefined);
    const mockStore = { load: loadSpy };

    // Create parent entities that will generate nested load queries
    const parentEntities = [
      createEntity('p1'),
      createEntity('p2'),
    ];

    // Each parent entity generates one nested load query targeting the child collection
    const loadQueriesFn = (entity: any) => [
      new EntityLoadQuery(
        'userContexts',
        mockStore as any,
        [['__userId', '==', entity.__id]],
        {},
      ),
    ];

    await processLoadQueries(parentEntities, loadQueriesFn);

    // Because optimize() batches the two equality queries into one 'in' query,
    // load should be called once with a batched query.
    expect(loadSpy).toHaveBeenCalledTimes(1);

    // Verify the batched query params
    expect(loadSpy).toHaveBeenCalledWith(
      [['__userId', 'in', ['p1', 'p2']]],
      {},
      undefined,
    );
  });

  it('should skip queries with empty in arrays (safety check)', async () => {
    const loadSpy = jest.fn().mockResolvedValue(undefined);
    const mockStore = { load: loadSpy };

    const parentEntities = [createEntity('p1')];

    // Simulate an optimized query that ended up with an empty 'in' array
    // (edge case that processLoadQueries explicitly guards against)
    const loadQueriesFn = () => [
      new EntityLoadQuery(
        'userContexts',
        mockStore as any,
        [['__userId', 'in', []]],
        {},
      ),
    ];

    await processLoadQueries(parentEntities, loadQueriesFn);

    // The empty 'in' query should be skipped entirely
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('should transpose and batch queries by query type across multiple stores', async () => {
    const contextLoadSpy = jest.fn().mockResolvedValue(undefined);
    const sessionLoadSpy = jest.fn().mockResolvedValue(undefined);

    const contextStore = { load: contextLoadSpy };
    const sessionStore = { load: sessionLoadSpy };

    const parentEntities = [
      createEntity('p1'),
      createEntity('p2'),
    ];

    // Each parent generates TWO nested query types (contexts + sessions)
    const loadQueriesFn = (entity: any) => [
      new EntityLoadQuery(
        'userContexts',
        contextStore as any,
        [['__userId', '==', entity.__id]],
        {},
      ),
      new EntityLoadQuery(
        'sessions',
        sessionStore as any,
        [['__ownerId', '==', entity.__id]],
        {},
      ),
    ];

    await processLoadQueries(parentEntities, loadQueriesFn);

    // With optimization enabled: 2 parents × 2 query types = 2 batched loads
    // (1 batched context load + 1 batched session load)
    expect(contextLoadSpy).toHaveBeenCalledTimes(1);
    expect(sessionLoadSpy).toHaveBeenCalledTimes(1);

    // Verify the batched query params for each type
    expect(contextLoadSpy).toHaveBeenCalledWith(
      [['__userId', 'in', ['p1', 'p2']]],
      {},
      undefined,
    );
    expect(sessionLoadSpy).toHaveBeenCalledWith(
      [['__ownerId', 'in', ['p1', 'p2']]],
      {},
      undefined,
    );
  });

  /**
   * [OPTIMIZATION] When optimize() is re-enabled, N equality queries of
   * the same type should be batched into ceil(N/30) 'in' queries.
   * With 2 parents, we should get 1 batched 'in' query per type, not 2 individual ones.
   */
  it('[OPTIMIZATION] should batch nested equality queries when optimize is enabled', async () => {
    const loadSpy = jest.fn().mockResolvedValue(undefined);
    const mockStore = { load: loadSpy };

    // Create 5 parent entities to generate 5 nested equality queries
    const parentEntities = Array.from({ length: 5 }, (_, i) =>
      createEntity(`p${i}`),
    );

    const loadQueriesFn = (entity: any) => [
      new EntityLoadQuery(
        'userContexts',
        mockStore as any,
        [['__userId', '==', entity.__id]],
        {},
      ),
    ];

    await processLoadQueries(parentEntities, loadQueriesFn);

    // When optimization is enabled: 5 equality queries -> 1 batched 'in' query
    // When optimization is disabled: 5 individual queries -> 5 load() calls
    // This test documents the expected optimized behavior.
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(loadSpy).toHaveBeenCalledWith(
      [['__userId', 'in', ['p0', 'p1', 'p2', 'p3', 'p4']]],
      {},
      undefined,
    );
  });

  it('should not batch queries if they contain queryOptions (like limits), preserving the options', async () => {
    const loadSpy = jest.fn().mockResolvedValue(undefined);
    const mockStore = { load: loadSpy };

    // Create 2 parent entities
    const parentEntities = [
      createEntity('p1'),
      createEntity('p2'),
    ];

    // Each parent generates a nested equality query, but WITH a queryOption (limit: 5)
    const loadQueriesFn = (entity: any) => [
      new EntityLoadQuery(
        'userContexts',
        mockStore as any,
        [['__userId', '==', entity.__id]],
        { limit: 5 },
      ),
    ];

    await processLoadQueries(parentEntities, loadQueriesFn);

    // If queryOptions are preserved correctly, these queries cannot be batched
    // because a batched 'in' query with a limit would apply the limit to the ENTIRE batch,
    // not per-parent. So it should fall back to individual queries, preserving the limit.
    expect(loadSpy).toHaveBeenCalledTimes(2);

    // Verify each call preserved the limit
    expect(loadSpy).toHaveBeenCalledWith(
      [['__userId', '==', 'p1']],
      { limit: 5 },
      undefined,
    );
    expect(loadSpy).toHaveBeenCalledWith(
      [['__userId', '==', 'p2']],
      { limit: 5 },
      undefined,
    );
  });
});

// ---------------------------------------------------------------------------
// 6. load() batching integration tests (Scenarios A, B, C)
// ---------------------------------------------------------------------------
import { TestBed } from '@angular/core/testing';
import { signalStore } from '@ngrx/signals';
import { withEntitiesAndDBMethods } from './app.store';
import { CachedListenersService } from '../firebase/cached-listeners.service';
import { DATABASE_SERVICE } from '../firebase/database.service';

describe('load() batching integration tests (Scenarios A, B, C)', () => {
  let store: any;
  let mockDb: any;
  let cachedListeners: CachedListenersService;

  beforeEach(() => {
    mockDb = {
      getEntities: jest.fn().mockResolvedValue([]),
      getEntity: jest.fn().mockResolvedValue(null),
    };

    TestBed.configureTestingModule({
      providers: [
        CachedListenersService,
        { provide: DATABASE_SERVICE, useValue: mockDb },
      ],
    });

    cachedListeners = TestBed.inject(CachedListenersService);

    const UserStore = signalStore(
      withEntitiesAndDBMethods('users'),
    );
    store = TestBed.runInInjectionContext(() => new UserStore());
  });

  afterEach(() => {
    cachedListeners.clearCache();
    jest.clearAllMocks();
  });

  it('Scenario A: Normal load should query DB and set unified timestamp', async () => {
    const ids = ['u1', 'u2'];
    mockDb.getEntities.mockResolvedValue([createEntity('u1'), createEntity('u2')]);

    await store.load([['__id', 'in', ids]], {});

    expect(mockDb.getEntities).toHaveBeenCalledTimes(2); // 1 for active, 1 for deleted
    expect(mockDb.getEntities).toHaveBeenNthCalledWith(1, 'users', [['__id', 'in', ids], ['_deleted', '==', false]], {});
    expect(mockDb.getEntities).toHaveBeenNthCalledWith(2, 'users', [['__id', 'in', ids], ['_deleted', '==', true]], {});

    const t1 = cachedListeners.getEntityLoadTime('users', '__id', 'u1');
    const t2 = cachedListeners.getEntityLoadTime('users', '__id', 'u2');
    expect(t1).toBeGreaterThan(0);
    expect(t1).toEqual(t2); // Unified timestamp
  });

  it('Scenario B: Overlapping batches should split fetch but unify timestamp', async () => {
    // 1. Initial load of u1..u5
    const initialIds = ['u1', 'u2', 'u3', 'u4', 'u5'];
    await store.load([['__id', 'in', initialIds]], {});
    mockDb.getEntities.mockClear();

    const initialTime = cachedListeners.getEntityLoadTime('users', '__id', 'u1');

    // 2. Wait a bit to ensure timestamp differs
    await new Promise((resolve) => setTimeout(resolve, 10));

    // 3. Subsequent load of u1..u6
    const overlappingIds = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
    await store.load([['__id', 'in', overlappingIds]], {});

    // It should group u1..u5 (having initialTime) and u6 (having -1)
    // For u1..u5, we expect a fetch with _updatedAt > initialTime
    // For u6, we expect a fetch with no _updatedAt filter
    expect(mockDb.getEntities).toHaveBeenCalledTimes(4); // 2 active fetches, 2 deleted fetches

    const u6Time = cachedListeners.getEntityLoadTime('users', '__id', 'u6');
    const u1Time = cachedListeners.getEntityLoadTime('users', '__id', 'u1');

    // Unified timestamp applied to ALL elements
    expect(u1Time).toBeGreaterThan(initialTime);
    expect(u1Time).toEqual(u6Time);
  });

  it('Scenario C: Active stream deduplication should filter out streamed IDs', async () => {
    // Simulate an active stream for 'u1'
    jest.spyOn(cachedListeners, 'isIdStreamed').mockImplementation((col, field, id) => {
      if (field === '__id' && id === 'u1') return true;
      return false;
    });

    const ids = ['u1', 'u2'];
    mockDb.getEntity.mockResolvedValue(createEntity('u2'));
    await store.load([['__id', 'in', ids]], {});

    // Only 'u2' should be fetched, using the optimized getEntity path since there's only 1 ID left
    expect(mockDb.getEntities).not.toHaveBeenCalled();
    expect(mockDb.getEntity).toHaveBeenCalledTimes(1);
    expect(mockDb.getEntity).toHaveBeenCalledWith('users', 'u2');

    // u1 should NOT have a load time since it was skipped
    expect(cachedListeners.getEntityLoadTime('users', '__id', 'u1')).toBe(-1);
    expect(cachedListeners.getEntityLoadTime('users', '__id', 'u2')).toBeGreaterThan(0);
  });
});
