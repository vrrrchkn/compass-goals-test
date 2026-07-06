export const MOCK_SIMULATION_USERS = [];
export const MOCK_SIMULATION_USER_CONTEXTS = [];

// Seed 1-20
for (let i = 1; i <= 20; i++) {
  MOCK_SIMULATION_USERS.push({
    __id: `id${i}`,
    name: `User id${i}`,
  });
  MOCK_SIMULATION_USER_CONTEXTS.push({
    __id: `id${i}_context`,
    userId: `id${i}`,
    data: `Context for user id${i}`,
  });
}

// Seed huge_0 to huge_50
for (let i = 0; i <= 50; i++) {
  MOCK_SIMULATION_USERS.push({
    __id: `huge_${i}`,
    name: `User huge_${i}`,
  });
  MOCK_SIMULATION_USER_CONTEXTS.push({
    __id: `huge_${i}_context`,
    userId: `huge_${i}`,
    data: `Context for user huge_${i}`,
  });
}

MOCK_SIMULATION_USERS.push({
  __id: `id99`,
  name: `User id99`,
});

MOCK_SIMULATION_USERS.push({
  __id: `id100`,
  name: `User id100`,
});
