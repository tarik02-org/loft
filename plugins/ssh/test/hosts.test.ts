import { expect, layer } from "@effect/vitest";
import { Folder } from "@loft/plugin/server/Folder";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { HostId } from "../src/Host.ts";
import { Hosts } from "../src/server/Hosts.ts";
import { sshHost } from "../src/testing/NodeSshHosts.ts";
import type { SshHost } from "../src/testing/NodeSshHosts.ts";
import { environments, HARBOUR, HostsHere, kept, PIER, said, wanted } from "./hostsHere.ts";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";

const at = ({ address, port }: SshHost) => ({ address, port });
/** What is written down for a way, which has passwords in it. */
const waysLeft = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = `${yield* (yield* Folder).path}/ways`;
  return (yield* fs.exists(folder)) ? yield* fs.readDirectory(folder) : [];
});

layer(HostsHere, { excludeTestServices: true })("hosts", (it) => {
  it.effect("are reached through those in their own list and no others, in its order", () =>
    Effect.gen(function* () {
      const { save, wayTo, remove } = yield* Hosts;
      const namesTo = (id: HostId) => Effect.map(wayTo(id), (way) => way.map(({ name }) => name));
      const one = yield* save(wanted("way-a"));
      const two = yield* save(wanted("way-b", { jumpIds: [one.id] }));
      const three = yield* save(wanted("way-c", { jumpIds: [two.id] }));
      // What `way-b` is reached through is its own matter.
      expect(yield* namesTo(three.id)).toEqual(["way-b", "way-c"]);
      const last = yield* save(wanted("way-d", { jumpIds: [three.id, one.id, two.id] }));
      expect(yield* namesTo(last.id)).toEqual(["way-c", "way-a", "way-b", "way-d"]);
      yield* save({ ...last, jumpIds: [one.id, two.id, three.id] });
      expect(yield* namesTo(last.id)).toEqual(["way-a", "way-b", "way-c", "way-d"]);
      yield* remove(two.id);
      expect(yield* namesTo(last.id)).toEqual(["way-a", "way-c", "way-d"]);
      expect(yield* namesTo(three.id)).toEqual(["way-c"]);
    }),
  );

  it.effect("are not reached through themselves, nor twice through one, nor through one that is gone", () =>
    Effect.gen(function* () {
      const { save } = yield* Hosts;
      const gate = yield* save(wanted("once-a"));
      const web = yield* save(wanted("once-b", { jumpIds: [gate.id] }));
      const refused = (jumpIds: ReadonlyArray<HostId>) =>
        Effect.map(Effect.flip(save({ ...web, jumpIds })), ({ message }) => message);
      expect(yield* refused([gate.id, web.id])).toBe("A host is twice on the way to once-b");
      expect(yield* refused([gate.id, gate.id])).toBe("A host is twice on the way to once-b");
      expect(yield* refused([HostId.make(crypto.randomUUID())])).toBe("A jump host of once-b no longer exists");
    }),
  );

  it.effect("have keys and jump hosts that are for all their zones, or a key that is for the server alone", () =>
    Effect.gen(function* () {
      const { save } = yield* Hosts;
      const both = { zones: onlyIn(PIER, HARBOUR) };
      const narrow = kept("narrow", { zones: onlyIn(PIER) });
      const refusal = yield* Effect.flip(save(wanted("zones-a", { ...both, credential: narrow })));
      expect(refusal.message).toBe("loft/narrow isn't in all zones of zones-a");
      yield* save(wanted("zones-a", { ...both, credential: kept("nowhere") }));
      const bastion = yield* save(wanted("zones-b", { credential: narrow }));
      const behind = yield* Effect.flip(save(wanted("zones-c", { ...both, jumpIds: [bastion.id] })));
      expect(behind.message).toBe("zones-b isn't in all zones of zones-c");
      yield* save(wanted("zones-c", { jumpIds: [bastion.id] }));
      const moved = yield* Effect.flip(save({ ...bastion, credential: null, zones: onlyIn(HARBOUR) }));
      expect(moved.message).toContain("zones-c is reached through zones-b");
      // For all zones there has to be a key for all.
      const wide = { zones: ALL_ZONES };
      const ofBoth = kept("both", both);
      expect((yield* Effect.flip(save(wanted("zones-e", { ...wide, credential: ofBoth })))).message).toContain(
        "isn't in all",
      );
      yield* save(wanted("zones-e", { ...wide, credential: kept("wide", wide) }));
      const other = yield* Effect.flip(save(wanted("zones-d", { credential: kept("token", { kind: "secret" }) })));
      expect(other.message).toContain("is neither an SSH key nor a login");
    }),
  );

  it.effect("take what settings say of them along, to another name and out of the list", () =>
    Effect.gen(function* () {
      const { save, remove } = yield* Hosts;
      const host = yield* save(wanted("name-a"));
      expect((yield* Effect.flip(save(wanted("NAME-A")))).message).toBe("There is a NAME-A already");
      yield* save({ ...host, name: "name-b" });
      yield* remove(host.id);
      expect(said.filter((one) => one.includes("name-"))).toEqual(["ssh/name-a is name-b", "ssh/name-b is gone"]);
    }),
  );

  it.effect("are saved once for a request that comes twice", () =>
    Effect.gen(function* () {
      const { save, list } = yield* Hosts;
      const newId = crypto.randomUUID();
      const [one, two] = [yield* save(wanted("twice"), newId), yield* save(wanted("twice"), newId)];
      expect(two).toEqual(one);
      expect((yield* list).filter(({ name }) => name === "twice")).toHaveLength(1);
    }),
  );

  it.effect("come from a config all or none, whatever their order, and leave those that are there", () =>
    Effect.gen(function* () {
      const { add, list, save } = yield* Hosts;
      const { id: _id, jumpIds: _jumpIds, ...plain } = wanted("");
      const before = yield* save(wanted("from-a", { about: "The way in" }));
      const of = (name: string, ...jumps: ReadonlyArray<string>) => ({ ...plain, name, jumps });
      const lost = yield* Effect.flip(add([of("from-x"), of("from-y", "from-x", "nobody")]));
      expect(lost.message).toContain("from-y is reached through nobody");
      yield* add([of("from-d", "from-a", "from-c"), of("from-c", "from-a"), of("from-a")]);
      const all = new Map((yield* list).map((host) => [host.name, host]));
      expect(all.has("from-x")).toBe(false);
      expect(all.get("from-a")).toEqual(before);
      expect(all.get("from-c")?.jumpIds).toEqual([before.id]);
      expect(all.get("from-d")?.jumpIds).toEqual([before.id, all.get("from-c")?.id]);
    }),
  );

  it.effect("are looked at one after the other on the way, each through those that are trusted", () =>
    Effect.gen(function* () {
      const { save, trust, untrusted } = yield* Hosts;
      const gate = yield* sshHost("gate", { _tag: "Password", password: "first tide" });
      const inner = yield* sshHost("inner", { _tag: "Answers", answers: [["Password: ", "second tide"]] });
      const first = yield* save(
        wanted("Look-Gate", { ...at(gate), credential: kept("gate", { password: "first tide" }) }),
      );
      const second = yield* save(
        wanted("look-inner", {
          ...at(inner),
          credential: kept("inner", { password: "second tide" }),
          jumpIds: [first.id],
        }),
      );
      const last = yield* save(wanted("look-last", { ...at(gate), jumpIds: [first.id, second.id] }));

      const one = yield* untrusted(last.id, false);
      expect(one).toMatchObject({ hostId: first.id, key: gate.key(), isChanged: false });
      expect(one?.fingerprint).toMatch(/^SHA256:[\w+/]{43}$/);
      yield* trust(first.id, gate.key());
      expect(yield* untrusted(last.id, false)).toMatchObject({ hostId: second.id, key: inner.key() });
      yield* trust(second.id, inner.key());
      expect(yield* untrusted(last.id, false)).toMatchObject({ hostId: last.id });
      yield* trust(last.id, gate.key());
      expect([yield* untrusted(last.id, false), yield* untrusted(last.id, true)]).toEqual([null, null]);

      yield* inner.setUpAnew;
      expect(yield* untrusted(last.id, false)).toBeNull();
      expect(yield* untrusted(last.id, true)).toMatchObject({
        hostId: second.id,
        key: inner.key(),
        isChanged: true,
      });
      expect(yield* waysLeft).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("say where a key is seen that Loft does not get to by itself", () =>
    Effect.gen(function* () {
      const { save, trust, untrusted } = yield* Hosts;
      const gate = yield* sshHost("hand", { _tag: "Password", password: "first tide" });
      const first = yield* save(wanted("by-hand", at(gate)));
      yield* trust(first.id, gate.key());
      const last = yield* save(wanted("behind-hand", { ...at(gate), jumpIds: [first.id] }));
      const { message } = yield* Effect.flip(untrusted(last.id, false));
      expect(message).toContain("Open the terminal of behind-hand: it shows the key.");
    }).pipe(Effect.scoped),
  );

  it.effect("stay while an environment is on them", () =>
    Effect.gen(function* () {
      const { remove, save } = yield* Hosts;
      const { id } = yield* save(wanted("works"));
      environments.set(id, ["nimbus"]);
      expect((yield* Effect.flip(remove(id))).message).toBe(
        "works is used as an environment (nimbus). Remove the environment first.",
      );
      environments.delete(id);
      yield* remove(id);
    }),
  );

  it.effect("say why one shows no key", () =>
    Effect.gen(function* () {
      const { save, untrusted } = yield* Hosts;
      const { port } = yield* Effect.scoped(sshHost("gone", { _tag: "Password", password: "" }));
      const host = yield* save(wanted("away", { address: "127.0.0.1", port }));
      const { message } = yield* Effect.flip(untrusted(host.id, false));
      expect(message).toMatch(/^away: .*Connection refused/);
    }),
  );
});
