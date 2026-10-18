import { RoutineMailboxId } from "@akeru/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import { SqlitePersistenceMemory } from "../../persistence/Layers/Sqlite.ts";
import { startFakeImapServer } from "./fakeImapServer.ts";
import { mailboxSecretName, makeRoutineMailboxes, resolveRoutineMailbox } from "./Mailboxes.ts";

const testLayer = Layer.mergeAll(
  ServerSecretStore.layer,
  Layer.fresh(SqlitePersistenceMemory),
).pipe(
  Layer.provideMerge(
    Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "akeru-mailboxes-test-" })),
  ),
);

const fakeServer = Effect.acquireRelease(
  Effect.promise(() =>
    startFakeImapServer({
      messages: [
        {
          uid: 10,
          from: [null, "old", "example.com"],
          to: [null, "you", "gmail.com"],
          subject: "Already here",
          body: "old",
        },
      ],
    }),
  ),
  (server) => Effect.promise(() => server.close()),
);

it.layer(testLayer.pipe(Layer.provideMerge(NodeServices.layer)))("RoutineMailboxes", (it) => {
  it.effect("connects, starts from the newest message, and keeps its place across restarts", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const mailboxes = yield* makeRoutineMailboxes({ connect: server.connect, timeoutMs: 2_000 });
      const connected = yield* mailboxes.connectMailbox({
        host: "127.0.0.1",
        port: server.port,
        username: "you@gmail.com",
        password: "app-password",
      });
      assert.strictEqual(connected.status, "ok");
      assert.strictEqual(connected.address, "you@gmail.com");
      assert.strictEqual(connected.label, "you@gmail.com");
      assert.notProperty(connected, "lastSeenUid");

      // The password is in the secret store, and nowhere in the database.
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const stored = yield* secrets.get(mailboxSecretName(connected.id));
      assert.strictEqual(new TextDecoder().decode(Option.getOrThrow(stored)), "app-password");
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<Record<string, unknown>>`SELECT * FROM routine_mailboxes`;
      assert.notInclude(JSON.stringify(rows), "app-password");
      assert.strictEqual(rows[0]?.last_seen_uid, 10);

      // Mail that was already there never comes back.
      assert.deepEqual(yield* mailboxes.poll(connected.id), []);
      server.state.messages.push({
        uid: 11,
        from: ["Landlord", "landlord", "example.com"],
        to: [null, "you+akeru", "gmail.com"],
        subject: "Rent due",
        body: "Pay on Friday.",
      });
      const fresh = yield* mailboxes.poll(connected.id);
      assert.deepEqual(
        fresh.map((message) => message.uid),
        [11],
      );

      // A restarted server reads the same place and does not fire again.
      const restarted = yield* makeRoutineMailboxes({ connect: server.connect, timeoutMs: 2_000 });
      assert.deepEqual(yield* restarted.poll(connected.id), []);

      // Restarting the watch skips mail that arrived while nothing watched.
      server.state.messages.push({
        uid: 12,
        from: [null, "someone", "example.com"],
        to: [null, "you", "gmail.com"],
        subject: "While off",
        body: "x",
      });
      yield* restarted.restartWatch(connected.id);
      assert.deepEqual(yield* restarted.poll(connected.id), []);
      assert.deepEqual(yield* restarted.poll(connected.id), []);
    }),
  );

  it.effect("refuses a wrong password without saving, and records failures as status", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer;
      const mailboxes = yield* makeRoutineMailboxes({ connect: server.connect, timeoutMs: 2_000 });
      const before = (yield* mailboxes.list).length;
      const refused = yield* mailboxes
        .connectMailbox({
          host: "127.0.0.1",
          port: server.port,
          username: "you@gmail.com",
          password: "wrong",
        })
        .pipe(Effect.flip);
      assert.strictEqual(refused.message, "Login failed — check the app password.");
      assert.strictEqual((yield* mailboxes.list).length, before);

      const connected = yield* mailboxes.connectMailbox({
        label: "Personal",
        host: "127.0.0.1",
        port: server.port,
        username: "you@gmail.com",
        password: "app-password",
        address: "you@gmail.com",
      });
      server.state.password = "rotated";
      const tested = yield* mailboxes.test(connected.id);
      assert.strictEqual(tested.status, "error");
      assert.strictEqual(tested.statusMessage, "Login failed — check the app password.");
      const failedPoll = yield* mailboxes.poll(connected.id).pipe(Effect.flip);
      assert.strictEqual(failedPoll.message, "Login failed — check the app password.");

      yield* mailboxes.remove(connected.id);
      assert.isNull(yield* mailboxes.get(connected.id));
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      assert.isTrue(Option.isNone(yield* secrets.get(mailboxSecretName(connected.id))));
    }),
  );
});

it("resolves the mailbox a bot's email routine reads", () => {
  const one = [
    { id: RoutineMailboxId.make("mailbox-1"), label: "Personal", address: "you@gmail.com" },
  ];
  const two = [
    ...one,
    { id: RoutineMailboxId.make("mailbox-2"), label: "Work", address: "me@work.com" },
  ];
  assert.match(
    (resolveRoutineMailbox([], undefined) as { error: string }).error,
    /No email mailbox is connected yet.*credential card/,
  );
  assert.deepEqual(resolveRoutineMailbox(one, undefined), { mailboxId: one[0]!.id });
  assert.deepEqual(resolveRoutineMailbox(two, "ME@work.com"), { mailboxId: two[1]!.id });
  assert.match(
    (resolveRoutineMailbox(two, undefined) as { error: string }).error,
    /Several mailboxes.*mailbox-2/,
  );
});
