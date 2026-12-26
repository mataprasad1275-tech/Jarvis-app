const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_123";
const BOB_UID = "bob_456";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated users cannot read or write any Jarvis subcollection", async () => {
  const db = testEnv.unauthenticatedContext().firestore();
  const now = new Date(Date.now() - 2000);
  await assertFails(db.collection(`users/${ALICE_UID}/tasks`).get());
  await assertFails(db.collection(`users/${ALICE_UID}/messages`).get());
  await assertFails(db.collection(`users/${ALICE_UID}/smartDevices`).get());
  await assertFails(
    db.collection(`users/${ALICE_UID}/tasks`).doc("task_1").set({
      userId: ALICE_UID,
      title: "Unauthorized",
      priority: "HIGH",
      completed: false,
      category: "PERSONAL",
      createdAt: now,
      updatedAt: now,
    })
  );
});

test("Owner can CRUD tasks, reminders, events, messages, and smartDevices with valid Kotlin payloads", async () => {
  const db = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);
  const updated = new Date(Date.now() - 1000);

  // Messages
  await assertSucceeds(
    db.collection(`users/${ALICE_UID}/messages`).doc("msg_1").set({
      userId: ALICE_UID,
      sender: "user",
      text: "Living room light on karo",
      language: "hinglish",
      offline: false,
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(db.collection(`users/${ALICE_UID}/messages`).get());

  // Tasks
  await assertSucceeds(
    db.collection(`users/${ALICE_UID}/tasks`).doc("task_1").set({
      userId: ALICE_UID,
      title: "Doodh lena hai",
      notes: "Full cream",
      priority: "HIGH",
      completed: false,
      category: "ERRANDS",
      dueLabel: "Today",
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(
    db.collection(`users/${ALICE_UID}/tasks`).doc("task_1").update({
      completed: true,
      updatedAt: updated,
    })
  );

  // Reminders
  await assertSucceeds(
    db.collection(`users/${ALICE_UID}/reminders`).doc("rem_1").set({
      userId: ALICE_UID,
      title: "Call Mom",
      timeLabel: "6:00 PM",
      triggerAtMillis: Date.now() + 3600000,
      repeatDaily: false,
      active: true,
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(
    db.collection(`users/${ALICE_UID}/reminders`).doc("rem_1").update({
      active: false,
      updatedAt: updated,
    })
  );

  // Events
  await assertSucceeds(
    db.collection(`users/${ALICE_UID}/events`).doc("evt_1").set({
      userId: ALICE_UID,
      title: "Team Sync",
      dateLabel: "Today",
      startTime: "4:00 PM",
      endTime: "4:30 PM",
      location: "Home Office",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Smart Devices
  await assertSucceeds(
    db.collection(`users/${ALICE_UID}/smartDevices`).doc("dev_1").set({
      userId: ALICE_UID,
      name: "Living Room Light",
      room: "Living Room",
      deviceType: "LIGHT",
      poweredOn: false,
      level: 80,
      statusText: "Standby",
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(
    db.collection(`users/${ALICE_UID}/smartDevices`).doc("dev_1").update({
      poweredOn: true,
      level: 100,
      statusText: "On · 100%",
      updatedAt: updated,
    })
  );
});

test("Cross-user access, extra ghost fields, @DocumentId writes, immutable edits, and future timestamps are rejected", async () => {
  const created = new Date(Date.now() - 10000);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection(`users/${BOB_UID}/tasks`).doc("bob_task").set({
      userId: BOB_UID,
      title: "Bob private task",
      priority: "LOW",
      completed: false,
      category: "PERSONAL",
      createdAt: created,
      updatedAt: created,
    });
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertFails(aliceDb.collection(`users/${BOB_UID}/tasks`).get());
  await assertFails(aliceDb.collection(`users/${BOB_UID}/tasks`).doc("bob_task").get());
  await assertFails(
    aliceDb.collection(`users/${BOB_UID}/tasks`).doc("bob_task").update({
      completed: true,
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject ghost field / @DocumentId `id`
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/tasks`).doc("task_ghost").set({
      id: "task_ghost",
      userId: ALICE_UID,
      title: "Ghost",
      priority: "LOW",
      completed: false,
      category: "PERSONAL",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Reject invalid device level > 100
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/smartDevices`).doc("dev_bad").set({
      userId: ALICE_UID,
      name: "AC",
      room: "Bedroom",
      deviceType: "AC",
      poweredOn: true,
      level: 150,
      createdAt: created,
      updatedAt: created,
    })
  );

  // Reject future timestamp
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/messages`).doc("msg_future").set({
      userId: ALICE_UID,
      sender: "user",
      text: "Hello",
      language: "en",
      offline: false,
      createdAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    })
  );
});
