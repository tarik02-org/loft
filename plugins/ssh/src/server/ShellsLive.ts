import { ask } from "@loft/database/Store";
import { TerminalId } from "@loft/domain/Terminal";
import { Terminals } from "@loft/plugin/server/Terminals";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { HostId } from "../Host.ts";
import { HostProblem } from "../Host.ts";
import { shellCommand } from "./config.ts";
import { Hosts } from "./Hosts.ts";
import { HostStore } from "./HostStore.ts";
import type { StoredHost } from "./HostStore.ts";
import { Shells } from "./Shells.ts";
import type { WantedShell } from "./Shells.ts";
import { Ways } from "./Ways.ts";

export const makeShells = Effect.fn("makeShells")(function* () {
  const store = yield* HostStore;
  const hosts = yield* Hosts;
  const ways = yield* Ways;
  const terminals = yield* Terminals;
  const random = yield* SecureRandom.SecureRandom;
  // A tab may come up on two devices at once, and is to have one.
  const oneByOne = Semaphore.withPermits(yield* Semaphore.make(1), 1);

  const end = (id: TerminalId) => Effect.andThen(terminals.close(id), ways.forget(id));

  /**
   * The way to a host, if a person has trusted all on it, or can look at the keys in the terminal alone: where one before
   * that asks for something by hand, nobody else gets to see them.
   */
  const wayFor = Effect.fnUntraced(function* (id: HostId) {
    const way = yield* hosts.wayTo(id);
    const unknown = way.findIndex(({ key }) => key === null);
    // Nobody has to sign in anywhere to see that of the first one.
    if (unknown > 0) {
      const needsTerminal = yield* Effect.catchTag(Effect.as(hosts.untrusted(id, false), false), "HostProblem", () =>
        Effect.succeed(true),
      );
      if (needsTerminal) {
        return way;
      }
    }
    return yield* hosts.mustBeTrusted(id);
  });
  /** Keeps what they say yes to there, for as long as that shell goes on. */
  const heed = Effect.fnUntraced(function* (terminalId: TerminalId, way: ReadonlyArray<StoredHost>) {
    const asked = way.filter(({ key }) => key === null);
    if (asked.length === 0) {
      return;
    }
    const names = asked.map(({ name }) => name);
    let agreed: ReadonlyMap<string, string> | undefined;
    do {
      yield* Effect.sleep("500 millis");
      agreed = yield* ways.agreed(terminalId, names);
    } while (agreed === undefined && (yield* terminals.get(terminalId))?.state === "running");
    for (const { id, name } of asked) {
      const key = agreed?.get(name);
      yield* key === undefined ? Effect.void : hosts.trust(id, key);
    }
    yield* ways.forget(terminalId);
  });

  const scope = yield* Effect.scope;
  // Those that another server had begun to heed.
  yield* ask(store.shells).pipe(
    Effect.flatMap(
      Effect.forEach(({ hostId, terminalId }) =>
        Effect.forkIn(Effect.ignore(Effect.flatMap(hosts.wayTo(hostId), (way) => heed(terminalId, way))), scope),
      ),
    ),
    Effect.forkIn(scope),
  );

  const openOne = Effect.fnUntraced(function* (
    way: ReadonlyArray<StoredHost>,
    { id, tab, folder: begins, instead }: WantedShell,
  ) {
    const before = yield* ask(tab === null ? store.pageOf(id) : store.shell(tab));
    const isThere = before !== undefined && (yield* terminals.get(before.terminalId)) !== undefined;
    if (isThere && before.terminalId !== instead) {
      return;
    }
    const terminalId = TerminalId.make(yield* random.uuidV4());
    const { folder, name } = yield* Effect.catchTag(
      ways.prepare(terminalId, way, { isLasting: false, begins }),
      "CredentialMissing",
      ({ detail }) => Effect.fail(new HostProblem({ detail })),
    );
    yield* terminals
      .open({ id: terminalId, title: way.at(-1)?.name ?? name, command: shellCommand(folder, name) })
      .pipe(
        Effect.tapError(() => ways.forget(terminalId)),
        Effect.catchTag("TerminalNotOpened", ({ detail }) => Effect.fail(new HostProblem({ detail }))),
      );
    const shell = { id: before?.id ?? tab ?? (yield* random.uuidV4()), hostId: id, terminalId, isPage: tab === null };
    const isOpen = yield* ask(store.open(shell, before?.terminalId ?? null));
    // Another server may have been faster.
    const left = isOpen ? before?.terminalId : terminalId;
    yield* left === undefined ? Effect.void : end(left);
    if (isOpen) {
      yield* Effect.forkIn(Effect.ignore(heed(terminalId, way)), scope);
    }
  }, oneByOne);

  const list = ask(store.shells);

  const open = Effect.fn("Shells.open")(function* (wanted: WantedShell) {
    yield* openOne(yield* wayFor(wanted.id), wanted);
  });

  const close = Effect.fn("Shells.close")(function* (tab: string) {
    const shell = yield* ask(store.shell(tab));
    yield* shell === undefined ? Effect.void : Effect.andThen(ask(store.close(tab)), end(shell.terminalId));
  });

  const closeWith: Shells["Service"]["closeWith"] = Effect.fn("Shells.closeWith")(function* (id, remove) {
    const all = yield* ask(store.shellsOf(id));
    yield* remove;
    yield* Effect.forEach(all, ({ terminalId }) => end(terminalId), { discard: true });
  });

  return Shells.of({ list, open, close, closeWith });
});

export const ShellsLive = Layer.effect(Shells, makeShells());
