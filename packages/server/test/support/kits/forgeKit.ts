import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import type { Line } from "@loft/domain/Permission";
import { OWN_STORE } from "@loft/domain/Credential";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { ForgeKind } from "@loft/plugin-coding/contract/Forge";
import { Accounts } from "@loft/plugin-coding/contract/Accounts";
import { Links } from "@loft/plugin-coding/server/Links";
import { Repositories } from "@loft/plugin-coding/server/Repositories";
import { Spoken } from "@loft/plugin-coding/server/Spoken";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as SqlClient from "effect/sql/SqlClient";

import { makeKeychain } from "../../../src/keychain/keychain.ts";
import { FORGE_ADDRESS, FORGE_TOKEN, TRACKER_ADDRESS } from "@loft/plugin-coding/testing/fakeForge";
import { lettingOut } from "../lettingOut.ts";
import { environment, say, thread, zone } from "../loft/acting.ts";
import { call } from "../plain.ts";
import { saveZone } from "../saidSettings.ts";
import { itemsOf } from "../threads.ts";
import { ofSet, zoneSays } from "../policies.ts";

// Accounts on code hosts and trackers, and threads that work with them.

/** What the plugin has for the app and for other plugins. `codingApp.plugin` has to run beside it. */
export const codingApp = lettingOut(
  [codingPlugin],
  Effect.all({ accounts: Accounts, links: Links, repositories: Repositories, spoken: Spoken }),
);

const ADDRESSES = {
  fake: FORGE_ADDRESS,
  tracker: TRACKER_ADDRESS,
} as const;
export type FakeKind = keyof typeof ADDRESSES;

let made = 0;
/** A token in the keychain, for threads of these zones. */
export const tokenFor = Effect.fnUntraced(function* (zoneIds: ReadonlyArray<ZoneId>, value: string) {
  const name = `forge-${(made += 1)}`;
  return yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name,
    description: "",
    zones: onlyIn(...zoneIds),
    value: { _tag: "Secret", value },
  });
});

interface NewAccount {
  readonly kind?: FakeKind;
  readonly address?: string;
  /** Any but `FORGE_TOKEN` has to be among the `tokens` of the fake host, and is the name of its person there. */
  readonly token?: string;
}
/** An account on a fake host for threads of the zone, added as a person does: the host is asked whose it is. */
export const account = Effect.fnUntraced(function* (
  zoneId: ZoneId,
  { kind = "fake", address = ADDRESSES[kind], token = FORGE_TOKEN }: NewAccount = {},
) {
  const credential = yield* tokenFor([zoneId], token);
  const { accounts } = yield* codingApp.services;
  return yield* accounts.add({ kind: ForgeKind.make(kind), address, credential });
});

/** Runs it beside the server, and waits for its end. */
export const shell = Effect.fnUntraced(function* (cwd: string, command: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const script = ChildProcess.make("sh", ["-c", command], { cwd, extendEnv: true, stdout: "ignore", stderr: "ignore" });
  yield* spawner.spawn(script).pipe(ChildProcessUtils.checked(script.command), Effect.scoped);
});

const ALLOWED = [ofSet("pulls", "allow"), ofSet("issues", "allow")];

/** Has a checkout of `acme/app` from a host made in this folder, as if it had been there before. */
export const checkedOut = Effect.fnUntraced(function* (
  cwd: string,
  { branch, kind = "fake" }: { readonly branch: string; readonly kind?: FakeKind },
) {
  const { host } = new URL(ADDRESSES[kind]);
  yield* shell(cwd, `git init -q -b ${branch} app && cd app && git remote add origin git@${host}:acme/app.git`);
});

interface Working {
  /** With it, the thread has a checkout of `acme/app` from the first host, on this branch. */
  readonly branch?: string;
  /** The hosts that its zone has accounts on. */
  readonly kinds?: ReadonlyArray<FakeKind>;
  readonly lines?: ReadonlyArray<Line>;
}
/** A thread on a machine in a zone of its own, which may use whatever is there. */
export const working = Effect.fnUntraced(function* ({ branch, kinds = ["fake"], lines = ALLOWED }: Working = {}) {
  const { id: zoneId, name } = yield* zone;
  yield* saveZone(zoneId, { name, settings: { equipment: { "*": "on" } } });
  yield* zoneSays(zoneId, ...lines);
  const accounts = yield* Effect.forEach(kinds, (kind) => account(zoneId, { kind }));
  const machine = yield* environment(zoneId);
  const { id, projectId } = yield* thread([machine]);
  if (branch !== undefined) {
    yield* checkedOut(machine.cwd, { branch, kind: kinds[0] ?? "fake" });
    yield* say(id, call("bash", { cwd: `${machine.cwd}/app`, command: "ls" }));
  }
  return { id, projectId, zoneId, accounts, cwd: machine.cwd };
});

/** What a thread was told by plugins. */
export const wakes = (id: ThreadId) =>
  Effect.map(itemsOf(id), (items) => items.flatMap(({ content }) => (content._tag === "Plugin" ? [content] : [])));

/** Has the links of a thread looked at with the next round, however short ago that was. */
export const lookNow = (id: ThreadId) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql`UPDATE plugin_coding.links SET looked_at = NULL WHERE thread_id = ${id}`.pipe(Effect.asVoid),
  );

/**
 * The same before each look for what comes of it. Once is not enough where something was changed on the host: a look that
 * had begun before that notes its time after it.
 */
export const lookingAnew =
  (id: ThreadId) =>
  <A, E, R>(look: Effect.Effect<A, E, R>) =>
    Effect.andThen(lookNow(id), look);

/** Waits until there are as many. */
export const untilSome = <A, E, R>(what: string, look: Effect.Effect<ReadonlyArray<A>, E, R>, count = 1) =>
  look.pipe(waitUntil(`${count} of these: ${what}`, (found) => found.length >= count));
