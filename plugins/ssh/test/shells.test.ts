import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { Hosts } from "../src/server/Hosts.ts";
import { Shells } from "../src/server/Shells.ts";
import { environments, HostsHere, terminals, wanted } from "./hostsHere.ts";

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP9TuQL0ulDCYPCW4";
const trusted = Effect.fnUntraced(function* (name: string) {
  const { save, trust } = yield* Hosts;
  const { id } = yield* save(wanted(name));
  yield* trust(id, KEY);
  return id;
});
const shellOf = (tab: string) =>
  Effect.flatMap(Shells, ({ list }) => Effect.map(list, (all) => all.find(({ id }) => id === tab)?.terminalId));

// What runs in them is in `packages/server/test/shellsOfHosts.test.ts`.
layer(HostsHere, { excludeTestServices: true })("shells on hosts", (it) => {
  it.effect("are not opened where nobody has looked at a key on the way", () =>
    Effect.gen(function* () {
      const { save } = yield* Hosts;
      const jump = yield* save(wanted("unknown"));
      const { id } = yield* save(wanted("behind", { jumpIds: [jump.id] }));
      const refusal = yield* Effect.flip((yield* Shells).open({ id, tab: crypto.randomUUID(), instead: null }));
      expect(refusal).toMatchObject({ _tag: "HostUntrusted", host: "unknown" });
    }),
  );

  it.effect("are one for each tab, on however many devices it comes up", () =>
    Effect.gen(function* () {
      const { open, close } = yield* Shells;
      const id = yield* trusted("one-each");
      const [tab, other] = [crypto.randomUUID(), crypto.randomUUID()];
      const wants = { id, tab, instead: null };
      yield* Effect.all([open(wants), open(wants), open({ ...wants, tab: other })], { concurrency: "unbounded" });
      const [first, second] = [yield* shellOf(tab), yield* shellOf(other)];
      expect(new Set(terminals.keys())).toEqual(new Set([first, second]));
      yield* close(tab);
      expect(yield* shellOf(tab)).toBeUndefined();
      expect([...terminals.keys()]).toEqual([second]);
      yield* close(other);
    }),
  );

  it.effect("take the place of one that has ended, once for two who ask", () =>
    Effect.gen(function* () {
      const { open, close } = yield* Shells;
      const id = yield* trusted("again");
      const tab = crypto.randomUUID();
      yield* open({ id, tab, instead: null });
      const ended = yield* Effect.flatMap(shellOf(tab), Effect.fromNullishOr);
      yield* open({ id, tab, instead: ended });
      const next = yield* shellOf(tab);
      yield* open({ id, tab, instead: ended });
      expect(yield* shellOf(tab)).toBe(next);
      expect([...terminals.keys()]).toEqual([next]);
      yield* close(tab);
    }),
  );

  it.effect("go with their host, and stay with one that is not removed", () =>
    Effect.gen(function* () {
      const { open, closeWith } = yield* Shells;
      const { remove } = yield* Hosts;
      const id = yield* trusted("goes");
      environments.set(id, ["nimbus"]);
      yield* open({ id, tab: null, instead: null });
      yield* Effect.flip(closeWith(id, remove(id)));
      expect(terminals.size).toBe(1);
      environments.delete(id);
      yield* closeWith(id, remove(id));
      expect(terminals.size).toBe(0);
    }),
  );
});
