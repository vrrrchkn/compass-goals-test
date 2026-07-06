/**
 * @jest-environment node
 */
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, setDoc, updateDoc, getDoc, deleteDoc, collection, addDoc } from 'firebase/firestore';

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-rules-test',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

afterEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

describe('Firestore Security Rules', () => {
  describe('Users Collection', () => {
    it('should allow authenticated users to read profiles, deny unauthenticated', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { name: 'Alice' });
      });
      const unauthedDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(unauthedDb, 'users/alice')));
      const bobDb = testEnv.authenticatedContext('bob').firestore();
      await assertSucceeds(getDoc(doc(bobDb, 'users/alice')));
    });

    it('should allow user to create their own profile', async () => {
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(
        setDoc(doc(aliceDb, 'users/alice'), { name: 'Alice', isAdmin: false })
      );
    });

    it('should deny user from creating profile with isAdmin=true', async () => {
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertFails(
        setDoc(doc(aliceDb, 'users/alice'), { name: 'Alice', isAdmin: true })
      );
    });

    it('should deny user from updating their own isAdmin flag', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { name: 'Alice', isAdmin: false });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertFails(updateDoc(doc(aliceDb, 'users/alice'), { isAdmin: true }));
    });

    it('should deny user from modifying adminOverridePaths', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { name: 'Alice', adminOverridePaths: [] });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertFails(updateDoc(doc(aliceDb, 'users/alice'), { adminOverridePaths: ['some/path'] }));
    });

    it('should allow user to transition accessState from 01 to 02 and set joinedWaitlistAt', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { accessState: '01 - submit interest' });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(updateDoc(doc(aliceDb, 'users/alice'), { accessState: '02 - waiting', joinedWaitlistAt: 123456789 }));
    });

    it('should deny user from transitioning accessState from 02 to 03', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { accessState: '02 - waiting' });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertFails(updateDoc(doc(aliceDb, 'users/alice'), { accessState: '03 - consent' }));
    });

    it('should allow admin to transition accessState from 02 to 03', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/admin'), { isAdmin: true });
        await setDoc(doc(context.firestore(), 'users/alice'), { accessState: '02 - waiting' });
      });
      const adminDb = testEnv.authenticatedContext('admin').firestore();
      await assertSucceeds(updateDoc(doc(adminDb, 'users/alice'), { accessState: '03 - consent' }));
    });

    it('should allow user to transition accessState from 03 to done', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { accessState: '03 - consent' });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(updateDoc(doc(aliceDb, 'users/alice'), { accessState: 'done' }));
    });

    it('should deny user from modifying joinedWaitlistAt after it is set', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { accessState: '02 - waiting', joinedWaitlistAt: 123 });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertFails(updateDoc(doc(aliceDb, 'users/alice'), { joinedWaitlistAt: 456 }));
    });

    it('should allow user to delete their own profile', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { name: 'Alice' });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(deleteDoc(doc(aliceDb, 'users/alice')));
    });

    it('should deny user from deleting another users profile', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/alice'), { name: 'Alice' });
      });
      const bobDb = testEnv.authenticatedContext('bob').firestore();
      await assertFails(deleteDoc(doc(bobDb, 'users/alice')));
    });

    it('should allow admin to delete another users profile', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/admin'), { isAdmin: true });
        await setDoc(doc(context.firestore(), 'users/alice'), { name: 'Alice' });
      });
      const adminDb = testEnv.authenticatedContext('admin').firestore();
      await assertSucceeds(deleteDoc(doc(adminDb, 'users/alice')));
    });
  });

  describe('UserContexts Collection', () => {
    it('should allow user to create their own context', async () => {
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(
        setDoc(doc(aliceDb, 'userContexts/ctx1'), {
          __userId: 'alice',
        })
      );
    });

    it('should deny user from creating context for someone else', async () => {
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertFails(
        setDoc(doc(aliceDb, 'userContexts/ctx1'), {
          __userId: 'bob',
        })
      );
    });

    it('should allow user to read their own context', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'userContexts/ctx1'), { __userId: 'alice' });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(getDoc(doc(aliceDb, 'userContexts/ctx1')));
    });

    it('should deny user from reading another users context', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'userContexts/ctx1'), { __userId: 'alice' });
      });
      const bobDb = testEnv.authenticatedContext('bob').firestore();
      await assertFails(getDoc(doc(bobDb, 'userContexts/ctx1')));
    });

    it('should allow admin to read another users context', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'users/admin'), { isAdmin: true });
        await setDoc(doc(context.firestore(), 'userContexts/ctx1'), { __userId: 'alice' });
      });
      const adminDb = testEnv.authenticatedContext('admin').firestore();
      await assertSucceeds(getDoc(doc(adminDb, 'userContexts/ctx1')));
    });

    it('should deny user from transferring their context to another user', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'userContexts/ctx1'), { __userId: 'alice' });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertFails(
        updateDoc(doc(aliceDb, 'userContexts/ctx1'), { __userId: 'bob' })
      );
    });

    it('should allow user to delete their own context', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'userContexts/ctx1'), { __userId: 'alice' });
      });
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(deleteDoc(doc(aliceDb, 'userContexts/ctx1')));
    });

    it('should deny user from deleting another users context', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'userContexts/ctx1'), { __userId: 'alice' });
      });
      const bobDb = testEnv.authenticatedContext('bob').firestore();
      await assertFails(deleteDoc(doc(bobDb, 'userContexts/ctx1')));
    });
  });

  describe('Default Deny', () => {
    it('should deny read/write to unknown collections', async () => {
      const aliceDb = testEnv.authenticatedContext('alice').firestore();
      await assertFails(addDoc(collection(aliceDb, 'unknownCollection'), { foo: 'bar' }));
      await assertFails(getDoc(doc(aliceDb, 'unknownCollection/123')));
    });
  });
});
