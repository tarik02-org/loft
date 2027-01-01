import type { Terminal, TerminalId } from "@loft/domain/Terminal";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Chunk } from "../secrets/mask.ts";
import { TerminalStore } from "./TerminalStore.ts";
import type { StoredTerminal, TerminalChange } from "./TerminalStore.ts";

interface TerminalInMemory extends StoredTerminal {
  readonly startedAt: number;
}
interface Printed extends Chunk {
  readonly printedAt: number;
}
export interface TerminalRows {
  readonly claimed: Set<TerminalId>;
  readonly terminals: Map<TerminalId, TerminalInMemory>;
  readonly followers: Map<TerminalId, { readonly server: string; readonly until: number }>;
  readonly output: Map<TerminalId, ReadonlyArray<Printed>>;
  /** What the threads are called whose agents run commands. */
  readonly titles: Map<ThreadId, string>;
}
export const makeTerminalRows = (): TerminalRows => ({
  claimed: new Set(),
  terminals: new Map(),
  followers: new Map(),
  output: new Map(),
  titles: new Map(),
});

/** For so long a server that is gone without a word keeps others from its terminals. */
const HELD = 10_000;

const shown = ({ startedAt: _startedAt, ...terminal }: TerminalInMemory): StoredTerminal => terminal;
const chunkOf = ({ offset, bytes }: Printed): Chunk => ({ offset, bytes });

/** `TerminalStore` over rows in memory. */
export const terminalStoreTest = ({ claimed, terminals, followers, output, titles }: TerminalRows) => {
  const some = (isSo: (terminal: TerminalInMemory) => boolean) => [...terminals.values()].filter(isSo).map(shown);
  const printed = (id: TerminalId) => output.get(id) ?? [];
  const threadOf = ({ threadId }: Pick<Terminal, "threadId">) =>
    threadId === null ? null : { id: threadId, title: titles.get(threadId) ?? "" };

  const hold = (id: TerminalId, server: string) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const before = followers.get(id);
      const isFree = before === undefined || before.server === server || before.until <= now;
      const isHeld = isFree && terminals.get(id)?.state === "running";
      if (isHeld) {
        followers.set(id, { server, until: now + HELD });
      }
      return isHeld;
    });
  const change = (id: TerminalId, next: TerminalChange) =>
    Effect.sync(() => {
      const before = terminals.get(id);
      if (before !== undefined) {
        terminals.set(id, { ...before, ...next });
      }
    });

  const heldBy = (id: TerminalId, server: string, now: number) => {
    const follower = followers.get(id);
    return follower?.server === server && follower.until > now;
  };
  return Layer.succeed(TerminalStore, {
    all: Effect.sync(() => ({
      terminals: some(() => true),
      output: [...output].flatMap(([id, chunks]) =>
        chunks.map(({ offset, bytes }) => ({ id, start: offset, size: bytes.length })),
      ),
    })),
    get: (id) => Effect.sync(() => some((one) => one.id === id)[0]),
    unfollowed: Effect.map(Clock.currentTimeMillis, (now) =>
      some(({ id, state }) => state === "running" && (followers.get(id)?.until ?? 0) <= now),
    ),
    reopen: (id, server) =>
      Effect.asVoid(Effect.andThen(change(id, { state: "running", exitCode: null }), hold(id, server))),
    hold,
    renew: (server, only) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const ids = [...followers]
          .filter(([id, one]) => one.server === server && (only === undefined || id === only))
          .map(([id]) => id);
        for (const id of ids) {
          followers.set(id, { server, until: now + HELD });
        }
        return ids;
      }),
    letGo: (id, server) =>
      Effect.sync(() => {
        if (followers.get(id)?.server === server) {
          followers.delete(id);
        }
      }),
    runningIn: (id) =>
      Effect.sync(() =>
        some((one) => one.environmentId === id && one.state === "running").map((one) => ({
          terminalId: one.id,
          title: one.title,
          thread: threadOf(one),
        })),
      ),
    ofProject: (id) => Effect.sync(() => some(({ projectId }) => projectId === id)),
    ofThread: (id) => Effect.sync(() => some(({ threadId }) => threadId === id)),
    ofCall: (id, callId) => Effect.sync(() => some((one) => one.threadId === id && one.callId === callId)[0]),
    add: (terminal, server) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const { threadId, callId } = terminal;
        const isKnown =
          threadId !== null && callId !== null && some((one) => one.threadId === threadId && one.callId === callId)[0];
        if (isKnown) {
          return false;
        }
        const fresh = { state: "running", exitCode: null, keptId: null, startedAt: now } as const;
        terminals.set(terminal.id, { ...terminal, operation: terminal.operation ?? null, ...fresh });
        followers.set(terminal.id, { server, until: now + HELD });
        return true;
      }),
    claimLaunch: (id, server) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const row = terminals.get(id);
        if (
          !row ||
          row.operation === null ||
          row.keptId !== null ||
          row.state !== "running" ||
          claimed.has(id) ||
          !heldBy(id, server, now)
        ) {
          return false;
        }
        claimed.add(id);
        return true;
      }),
    updateOperation: (id, server, step) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const row = terminals.get(id);
        if (
          !row ||
          row.operation === null ||
          row.state !== "running" ||
          (server !== null && !heldBy(id, server, now))
        ) {
          return false;
        }
        terminals.set(id, "keptId" in step ? { ...row, ...step } : { ...row, ...step, sealed: null });
        return true;
      }),
    change,
    remove: (id) =>
      Effect.sync(() => {
        claimed.delete(id);
        for (const rows of [terminals, followers, output]) {
          rows.delete(id);
        }
      }),
    forgetGiven: Effect.sync(() => {
      for (const terminal of terminals.values()) {
        if (terminal.state !== "running") {
          terminals.set(terminal.id, { ...terminal, sealed: null });
        }
      }
    }),
    output: (id, from) =>
      Effect.sync(() =>
        printed(id)
          .filter(({ offset }) => offset >= from)
          .map(chunkOf),
      ),
    endOf: (id) => Effect.sync(() => Math.max(0, ...printed(id).map(({ offset, bytes }) => offset + bytes.length))),
    printedAt: (id) => Effect.sync(() => printed(id).at(-1)?.printedAt ?? terminals.get(id)?.startedAt),
    append: (id, chunk, most, server) =>
      Effect.map(Clock.currentTimeMillis, (printedAt) => {
        const end = chunk.offset + chunk.bytes.length;
        // Of one that is larger than all that is kept, the end.
        const bytes = chunk.bytes.slice(Math.max(0, chunk.bytes.length - most));
        const offset = end - bytes.length;
        const before = printed(id);
        if (followers.get(id)?.server !== server || before.some((one) => one.offset === offset)) {
          return;
        }
        output.set(
          id,
          [...before, { offset, bytes, printedAt }]
            .toSorted((one, other) => one.offset - other.offset)
            .filter((one) => one.offset >= end - most),
        );
      }),
  });
};
