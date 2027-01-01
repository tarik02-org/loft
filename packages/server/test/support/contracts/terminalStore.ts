import { CallId } from "@loft/domain/CallId";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { TerminalId } from "@loft/domain/Terminal";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { TerminalStore } from "../../../src/terminals/TerminalStore.ts";
import type { AddTerminal } from "../../../src/terminals/TerminalStore.ts";

/** What terminals are of, wherever that is kept. */
export class TerminalGround extends Context.Service<
  TerminalGround,
  {
    readonly environment: Effect.Effect<EnvironmentId>;
    readonly thread: (title: string) => Effect.Effect<{ readonly id: ThreadId; readonly projectId: ProjectId }>;
    /** So long goes by for who follows them. */
    readonly passes: (time: Duration.Duration) => Effect.Effect<void>;
  }
>()("@loft/server/test/TerminalGround") {}

const chunk = (text: string, offset: number) => ({ bytes: new TextEncoder().encode(text), offset });
/** One that this server follows. */
const shellHere = Effect.fnUntraced(function* (server: string, more: Partial<AddTerminal> = {}) {
  const ground = yield* TerminalGround;
  const id = TerminalId.make(crypto.randomUUID());
  const environmentId = more.environmentId ?? (yield* ground.environment);
  const projectId = more.projectId ?? (yield* ground.thread("Tides")).projectId;
  const row = {
    threadId: null,
    callId: null,
    title: "shell",
    command: null,
    cwd: null,
    sealed: null,
    isLog: false,
    shell: null,
    readsInput: true,
  };
  const isAdded = yield* (yield* TerminalStore).add({ ...row, ...more, id, environmentId, projectId }, server);
  return { id, isAdded, environmentId, projectId };
});
const kept = Effect.fnUntraced(function* (id: TerminalId) {
  const store = yield* TerminalStore;
  const chunks = yield* store.output(id, 0);
  return {
    text: chunks.map(({ bytes }) => new TextDecoder().decode(bytes)).join(""),
    from: chunks[0]?.offset,
    end: yield* store.endOf(id),
  };
});

/** What a store of terminals promises, wherever it keeps them. */
export const terminalStoreContract = <E>(where: Layer.Layer<TerminalStore | TerminalGround, E>) => {
  layer(where)("a store of terminals", (it) => {
    it.effect("has one as it was added, and one alone for a call of an agent", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* TerminalStore, yield* TerminalGround];
        const { id: threadId, projectId } = yield* ground.thread("Harbour");
        const callId = CallId.make("call");
        const of = { threadId, callId, projectId, title: "ls", command: "ls -l", cwd: "/srv" };
        const how = { shell: "/bin/zsh", readsInput: false };
        const first = yield* shellHere("a", { ...of, ...how, sealed: Uint8Array.of(1, 0, 255) });
        const again = yield* shellHere("b", of);
        expect([first.isAdded, again.isAdded]).toEqual([true, false]);
        const { id, environmentId } = first;
        const stored = {
          ...of,
          ...how,
          id,
          environmentId,
          sealed: Uint8Array.of(1, 0, 255),
          keptId: null,
          operation: null,
          exitCode: null,
          isLog: false,
        };
        expect(yield* store.ofCall(threadId, callId)).toEqual({ ...stored, state: "running" });
        expect(yield* store.get(again.id)).toBeUndefined();
        expect(yield* store.ofCall(threadId, CallId.make("other"))).toBeUndefined();
        const shell = yield* shellHere("a", { projectId });
        expect((yield* store.ofProject(projectId)).map((one) => one.id)).toEqual([id, shell.id]);
        expect((yield* store.ofThread(threadId)).map((one) => one.id)).toEqual([id]);
        // A person may have many.
        expect((yield* shellHere("a", { projectId })).isAdded).toBe(true);
      }),
    );

    it.effect("grants a single irrevocable launch claim across competing followers", () =>
      Effect.gen(function* () {
        const store = yield* TerminalStore;
        const { id } = yield* shellHere("a", {
          operation: { detail: "build", target: { _tag: "Local" }, deadline: null },
        });
        const attempts = yield* Effect.all([store.claimLaunch(id, "a"), store.claimLaunch(id, "a")], {
          concurrency: "unbounded",
        });
        expect(attempts.filter(Boolean)).toHaveLength(1);
        yield* store.letGo(id, "a");
        expect(yield* store.hold(id, "b")).toBe(true);
        expect(yield* store.claimLaunch(id, "b")).toBe(false);
        expect(yield* store.updateOperation(id, "a", { keptId: "late" })).toBe(false);
        expect(yield* store.updateOperation(id, "a", { state: "lost", exitCode: null })).toBe(false);
        expect(yield* store.updateOperation(id, "b", { keptId: "ok" })).toBe(true);
        expect(yield* store.updateOperation(id, null, { state: "lost", exitCode: null })).toBe(true);
        expect(yield* store.updateOperation(id, "b", { state: "exited", exitCode: 0 })).toBe(false);
        expect(yield* store.updateOperation(id, "b", { keptId: "late" })).toBe(false);
      }),
    );

    it.effect("changes only what is said, and forgets what those were given that do not run any more", () =>
      Effect.gen(function* () {
        const store = yield* TerminalStore;
        const given = { sealed: Uint8Array.of(7) };
        const [{ id }, { id: running }] = [yield* shellHere("a", given), yield* shellHere("a", given)];
        yield* store.change(id, { keptId: "kept", cwd: "/tmp" });
        yield* store.change(id, { state: "exited", exitCode: 3 });
        expect(yield* store.get(id)).toMatchObject({
          keptId: "kept",
          cwd: "/tmp",
          state: "exited",
          exitCode: 3,
          ...given,
        });
        yield* store.forgetGiven;
        expect(yield* store.get(id)).toMatchObject({ sealed: null });
        expect(yield* store.get(running)).toMatchObject(given);
      }),
    );

    it.effect("tells what runs in an environment, and whose that is", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* TerminalStore, yield* TerminalGround];
        const environmentId = yield* ground.environment;
        const { id: threadId, projectId } = yield* ground.thread("Harbour");
        const command = { threadId, callId: CallId.make("call"), projectId, environmentId, title: "make" };
        const [one, other, over] = [
          yield* shellHere("a", { environmentId }),
          yield* shellHere("a", command),
          yield* shellHere("a", { environmentId }),
        ];
        yield* shellHere("a");
        yield* store.change(over.id, { state: "exited" });
        expect(yield* store.runningIn(environmentId)).toEqual([
          { terminalId: one.id, title: "shell", thread: null },
          { terminalId: other.id, title: "make", thread: { id: threadId, title: "Harbour" } },
        ]);
      }),
    );

    it.effect("is followed by one server, until that lets go or is not heard of any more", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* TerminalStore, yield* TerminalGround];
        const { id } = yield* shellHere("a");
        const isFree = Effect.map(store.unfollowed, (all) => all.some((one) => one.id === id));
        expect([yield* isFree, yield* store.hold(id, "b"), yield* store.hold(id, "a")]).toEqual([false, false, true]);
        yield* store.letGo(id, "b");
        expect(yield* store.hold(id, "b")).toBe(false);
        yield* store.letGo(id, "a");
        expect([yield* isFree, yield* store.hold(id, "b")]).toEqual([true, true]);
        yield* ground.passes(Duration.seconds(8));
        expect(yield* store.renew("b", id)).toEqual([id]);
        yield* ground.passes(Duration.seconds(8));
        expect(yield* store.hold(id, "a")).toBe(false);
        yield* ground.passes(Duration.seconds(3));
        expect([yield* isFree, yield* store.hold(id, "a")]).toEqual([true, true]);
        expect(yield* store.renew("b", id)).toEqual([]);
        // Nobody begins to follow one that is over.
        yield* store.letGo(id, "a");
        yield* store.change(id, { state: "exited" });
        expect([yield* isFree, yield* store.hold(id, "a")]).toEqual([false, false]);
      }),
    );

    it.effect("runs again by the server that wants it to, and is nobody else's to end meanwhile", () =>
      Effect.gen(function* () {
        const store = yield* TerminalStore;
        const { id } = yield* shellHere("a");
        yield* store.letGo(id, "a");
        yield* store.change(id, { state: "exited", exitCode: 3 });
        yield* store.reopen(id, "b");
        expect(yield* store.get(id)).toMatchObject({ state: "running", exitCode: null });
        expect((yield* store.unfollowed).some((one) => one.id === id)).toBe(false);
        expect([yield* store.hold(id, "a"), yield* store.hold(id, "b")]).toEqual([false, true]);
        // Another server that follows it still keeps it.
        yield* store.reopen(id, "a");
        expect([yield* store.hold(id, "a"), yield* store.hold(id, "b")]).toEqual([false, true]);
      }),
    );

    it.effect("renews all that a server holds, and tells which these are", () =>
      Effect.gen(function* () {
        const store = yield* TerminalStore;
        const server = crypto.randomUUID();
        const [one, other] = [yield* shellHere(server), yield* shellHere(server)];
        yield* shellHere("another");
        expect(new Set(yield* store.renew(server))).toEqual(new Set([one.id, other.id]));
        expect(yield* store.renew(server, other.id)).toEqual([other.id]);
      }),
    );

    it.effect("keeps what was printed in order, once, and the end of what is more than may be kept", () =>
      Effect.gen(function* () {
        const store = yield* TerminalStore;
        const { id } = yield* shellHere("a");
        expect(yield* kept(id)).toEqual({ text: "", from: undefined, end: 0 });
        yield* store.append(id, chunk("one ", 0), 100, "a");
        yield* store.append(id, chunk("two ", 4), 100, "a");
        yield* store.append(id, chunk("TWO ", 4), 100, "a");
        expect(yield* kept(id)).toEqual({ text: "one two ", from: 0, end: 8 });
        expect((yield* store.output(id, 4)).map(({ offset }) => offset)).toEqual([4]);
        yield* store.append(id, chunk("three", 8), 10, "a");
        // Of a piece that is cut into, all goes.
        expect(yield* kept(id)).toEqual({ text: "two three", from: 4, end: 13 });
        yield* store.append(id, chunk("0123456789", 13), 8, "a");
        expect(yield* kept(id)).toEqual({ text: "23456789", from: 15, end: 23 });
      }),
    );

    it.effect("takes nothing from a server that does not follow it any more", () =>
      Effect.gen(function* () {
        const store = yield* TerminalStore;
        const { id } = yield* shellHere("new");
        yield* store.append(id, chunk("kept", 0), 8, "new");
        yield* store.append(id, chunk("ahead of it", 20), 8, "old");
        expect(yield* kept(id)).toEqual({ text: "kept", from: 0, end: 4 });
      }),
    );

    it.effect("knows when it printed last, or was started, and forgets all of one that is removed", () =>
      Effect.gen(function* () {
        const store = yield* TerminalStore;
        const { id } = yield* shellHere("a");
        const started = yield* store.printedAt(id);
        expect(started).toEqual(expect.any(Number));
        yield* store.append(id, chunk("text", 0), 100, "a");
        expect(yield* store.printedAt(id)).toEqual(expect.any(Number));
        yield* store.remove(id);
        expect([yield* store.get(id), yield* store.printedAt(id), yield* store.output(id, 0)]).toEqual([
          undefined,
          undefined,
          [],
        ]);
      }),
    );
  });
};
