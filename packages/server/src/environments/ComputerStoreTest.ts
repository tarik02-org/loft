import { refusedAsSecond } from "@loft/database/testing/refused";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ComputerStore } from "./ComputerStore.ts";
import type { ComputerRecord } from "./ComputerStore.ts";
import { TicketStore } from "./TicketStore.ts";
import type { TicketAt } from "./TicketStore.ts";

/** Computers by their keys, and what was dropped from them. */
export interface ComputerRows {
  readonly computers: Map<string, ComputerRecord>;
  readonly uses: Array<TicketAt & { readonly threadId: ThreadId }>;
  /** Threads that are there, and that nobody has settled. */
  readonly openThreads: Set<ThreadId>;
}
export const makeComputerRows = (): ComputerRows => ({ computers: new Map(), uses: [], openThreads: new Set() });

/** What becomes of them with an environment that is deleted. */
export const withoutEnvironment = ({ computers, uses }: ComputerRows, id: EnvironmentId): void => {
  for (const [key, computer] of computers) {
    if (computer.environmentId === id) {
      computers.set(key, { ...computer, environmentId: null });
    }
  }
  const left = uses.filter(({ environmentId }) => environmentId !== id);
  uses.splice(0, uses.length, ...left);
};

/** `ComputerStore` over rows in memory. */
export const computerStoreTest = ({ computers }: ComputerRows) => {
  const all = () =>
    [...computers.values()].toSorted((one, other) => (one.key < other.key ? -1 : one.key > other.key ? 1 : 0));
  const present = () => all().filter(({ environmentId }) => environmentId !== null);
  const change = (key: string, to: Partial<ComputerRecord>) =>
    Effect.map(Clock.currentTimeMillis, (seenAt) => {
      const computer = computers.get(key);
      if (computer !== undefined) {
        computers.set(key, { ...computer, ...to, seenAt });
      }
    });
  return Layer.succeed(ComputerStore, {
    all: Effect.sync(all),
    present: Effect.sync(present),
    byKey: (key) => Effect.sync(() => computers.get(key)),
    get: (id) => Effect.sync(() => all().find(({ environmentId }) => environmentId === id)),
    still: (ids) =>
      Effect.sync(
        () => new Set(present().flatMap(({ environmentId: id }) => (id !== null && ids.includes(id) ? [id] : []))),
      ),
    add: ({ key, environmentId, system, arch }) =>
      Effect.flatMap(Clock.currentTimeMillis, (seenAt) => {
        if (computers.has(key) || all().some((one) => one.environmentId === environmentId)) {
          return refusedAsSecond;
        }
        const nothingSaid = { paused: null, trouble: null, rules: null, tickets: [], hasLeft: false };
        const noUpdate = { version: null, updates: null, updateAskedAt: null, updateProblem: null };
        computers.set(key, { key, environmentId, system, arch, seenAt, ...nothingSaid, ...noUpdate });
        return Effect.void;
      }),
    renew: (key, next) =>
      Effect.sync(() => {
        const computer = computers.get(key);
        if (computer !== undefined && !computers.has(next)) {
          computers.delete(key);
          computers.set(next, { ...computer, key: next });
        }
        return computers.has(next);
      }),
    say: change,
    runs: (key, { version, updates, notUpdated = null }) =>
      Effect.suspend(() => {
        const before = computers.get(key);
        const isSame = before?.version === version;
        return change(key, {
          version,
          updates,
          updateAskedAt: isSame && notUpdated === null ? before.updateAskedAt : null,
          updateProblem: notUpdated ?? (isSame ? before.updateProblem : null),
        });
      }),
    askUpdate: (id) =>
      Effect.flatMap(Clock.currentTimeMillis, (updateAskedAt) => {
        const key = all().find(({ environmentId }) => environmentId === id)?.key ?? "";
        return change(key, { updateAskedAt, updateProblem: null });
      }),
    notUpdated: (key, updateProblem) => change(key, { updateAskedAt: null, updateProblem }),
    seen: (key) => change(key, {}),
    leave: (key) => change(key, { hasLeft: true }),
  });
};

const isOf = (ticket: TicketAt) => (one: TicketAt) =>
  one.environmentId === ticket.environmentId && one.path === ticket.path;
const once = (found: ReadonlyArray<TicketAt>) =>
  found
    .filter((ticket, at) => found.findIndex(isOf(ticket)) === at)
    .map(({ environmentId, path }) => ({ environmentId, path }));

/** `TicketStore` over the same rows. */
export const ticketStoreTest = ({ uses, openThreads }: ComputerRows) => {
  const use = (ticket: TicketAt, threadId: ThreadId) => {
    if (!uses.filter(isOf(ticket)).some((one) => one.threadId === threadId)) {
      uses.push({ environmentId: ticket.environmentId, path: ticket.path, threadId });
    }
  };
  return Layer.succeed(TicketStore, {
    use: (ticket, threadId) => Effect.sync(() => use(ticket, threadId)),
    copy: (from, to) =>
      Effect.sync(() => {
        for (const ticket of uses.filter(({ threadId }) => threadId === from)) {
          use(ticket, to);
        }
      }),
    used: Effect.sync(() => once(uses)),
    over: Effect.sync(() =>
      once(uses).filter((ticket) => !uses.filter(isOf(ticket)).some(({ threadId }) => openThreads.has(threadId))),
    ),
    forget: (ticket) =>
      Effect.sync(() => {
        const left = uses.filter((one) => !isOf(ticket)(one));
        uses.splice(0, uses.length, ...left);
      }),
  });
};
