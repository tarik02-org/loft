import { expect, layer } from "@effect/vitest";
import { markOfText } from "@loft/domain/FilePlace";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";

import type { HostId } from "../src/Host.ts";
import { HostFiles } from "../src/server/HostFiles.ts";
import { Hosts } from "../src/server/Hosts.ts";
import { hasSshd, sshdHere } from "../src/testing/sshdHere.ts";
import { sshHost } from "../src/testing/NodeSshHosts.ts";
import { HostsHere, kept, wanted } from "./hostsHere.ts";

/** A host whose files are those of a folder of the test, behind another one if that is said. */
const hostHere = Effect.fnUntraced(function* (name: string, isBehind = false) {
  const { save, trust } = yield* Hosts;
  const { agent, home, key, port, user, breakOff } = yield* sshdHere();
  const at = { address: "127.0.0.1", user };
  const jumpIds: Array<HostId> = [];
  if (isBehind) {
    const gate = yield* sshHost(`${name}-gate`, { _tag: "Answers", answers: [["Password: ", "first tide"]] });
    const credential = kept(`${name}-gate`, { password: "first tide" });
    const saved = yield* save(wanted(`${name}-gate`, { ...at, port: gate.port, credential }));
    yield* trust(saved.id, gate.key());
    jumpIds.push(saved.id);
  }
  const { id } = yield* save(
    wanted(name, { ...at, port, jumpIds, credential: kept(`${name}-key`, { kind: "ssh", agent }) }),
  );
  yield* trust(id, key);
  return { id, home, breakOff, host: yield* Effect.map((yield* Hosts).wayTo(id), (way) => way.at(-1)) };
});

const bytesOf = (size: number) => Uint8Array.from({ length: size }, (_, index) => (index * 7) % 251);
const isSame = (one: Uint8Array, other: Uint8Array) => Buffer.compare(one, other) === 0;

layer(HostsHere, { excludeTestServices: true, timeout: "1 minute" })("files of a host", (it) => {
  it.effect.skipIf(!hasSshd)("are those there, also behind a jump host, with links as what they lead to", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const files = yield* HostFiles;
      const { id, home } = yield* hostHere("listed", true);
      yield* fs.makeDirectory(`${home}/site`);
      yield* fs.writeFileString(`${home}/Caddyfile`, "tides.example {\n}\n");
      yield* fs.symlink(`${home}/site`, `${home}/current`);
      yield* fs.symlink(`${home}/nowhere`, `${home}/lost`);
      expect(yield* files.home(id)).toBe(home);
      const { entries, isCut } = yield* files.folder(id, home);
      expect(entries.map(({ name, kind }) => [name, kind])).toEqual([
        ["Caddyfile", "file"],
        ["current", "directory"],
        ["lost", "file"],
        ["site", "directory"],
      ]);
      expect([entries[0]?.size, isCut]).toEqual([18, false]);
      const missing = yield* Effect.flip(files.folder(id, `${home}/nothing`));
      expect(missing.message).toBe(`There is no ${home}/nothing`);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!hasSshd)(
    "are reached over two others, one behind the other, whatever these are reached through",
    () =>
      Effect.gen(function* () {
        const { save } = yield* Hosts;
        const files = yield* HostFiles;
        const [one, two, last] = [
          yield* hostHere("over-one"),
          yield* hostHere("over-two"),
          yield* hostHere("over-last"),
        ];
        const nowhere = yield* save(wanted("over-nowhere", { address: "127.0.0.1", port: 1 }));
        const change = Effect.fnUntraced(function* (id: HostId, jumpIds: ReadonlyArray<HostId>) {
          const host = (yield* (yield* Hosts).list).find((known) => known.id === id);
          yield* save({ ...(yield* Effect.fromNullishOr(host)), jumpIds });
        });
        yield* change(two.id, [nowhere.id]);
        yield* change(last.id, [one.id, two.id]);
        expect(yield* files.home(last.id)).toBe(last.home);
        // By itself it goes its own way.
        expect((yield* Effect.flip(files.home(two.id))).message).toContain("over-nowhere");
        yield* change(last.id, [two.id, nowhere.id, one.id]);
        expect((yield* Effect.flip(files.home(last.id))).message).toContain("over-nowhere");
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!hasSshd)("are texts that a person changes, unless somebody else has done so meanwhile", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const files = yield* HostFiles;
      const { id, home } = yield* hostHere("edited");
      const path = `${home}/tides.env`;
      expect(yield* files.read(id, path)).toEqual({ _tag: "Gone" });
      yield* files.save(id, path, { before: null, text: "PORT=80\n" });
      yield* fs.chmod(path, 0o640);
      yield* files.save(id, path, { before: markOfText("PORT=80\n"), text: "PORT=8080 # Хвилі\n" });
      expect(yield* files.read(id, path)).toMatchObject({ _tag: "Text", text: "PORT=8080 # Хвилі\n" });
      // It is the same file as before, with its rights.
      expect((yield* fs.stat(path)).mode & 0o777).toBe(0o640);
      const late = yield* Effect.flip(files.save(id, path, { before: markOfText("PORT=80\n"), text: "" }));
      expect(late).toMatchObject({ _tag: "FileMovedOn" });
      yield* fs.writeFile(`${home}/picture`, Uint8Array.of(0xff, 0xd8, 0));
      expect(yield* files.read(id, `${home}/picture`)).toMatchObject({ _tag: "Other", why: "noText" });
      expect(yield* files.read(id, home)).toMatchObject({ _tag: "Other", why: "folder" });
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!hasSshd)("get other names and go, and nothing is written over by that", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const files = yield* HostFiles;
      const { id, home } = yield* hostHere("moved");
      yield* files.makeFolder(id, `${home}/a`);
      yield* fs.makeDirectory(`${home}/a/deep`);
      yield* fs.writeFileString(`${home}/a/deep/note`, "one");
      yield* fs.writeFileString(`${home}/kept`, "two");
      yield* fs.symlink(`${home}/kept`, `${home}/a/link`);
      const taken = yield* Effect.flip(files.rename(id, `${home}/a`, `${home}/kept`));
      expect(taken.message).toBe("There is a kept already");
      expect((yield* Effect.flip(files.makeFolder(id, `${home}/a`))).message).toBe("There is a a already");
      yield* files.rename(id, `${home}/a`, `${home}/b`);
      expect(yield* fs.readFileString(`${home}/b/deep/note`)).toBe("one");
      yield* files.remove(id, `${home}/b`);
      // Twice is the same as once, and what a link leads to stays.
      yield* files.remove(id, `${home}/b`);
      expect([yield* fs.exists(`${home}/b`), yield* fs.readFileString(`${home}/kept`)]).toEqual([false, "two"]);
      expect((yield* Effect.flip(files.remove(id, "/"))).message).toContain("not deleted");
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!hasSshd)("come and go whole, in pieces, and tell how far they are without a gap", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const files = yield* HostFiles;
      const { id, home } = yield* hostHere("large");
      const all = bytesOf(3_000_001);
      let to = 0;
      const tell = (now: number) => {
        to = now;
      };
      const broken = Stream.concat(Stream.make(all.subarray(0, 1_000_000)), Stream.fail("broken off" as const));
      const part = `${home}/.part`;
      expect(yield* Effect.flip(files.write(id, part, 0, broken, tell))).toBe("broken off");
      expect(isSame((yield* fs.readFile(part)).subarray(0, to), all.subarray(0, to))).toBe(true);
      yield* files.write(id, part, to, Stream.make(all.subarray(to)), tell);
      expect(to).toBe(all.length);
      yield* fs.writeFileString(`${home}/backup`, "the one before");
      yield* fs.chmod(`${home}/backup`, 0o600);
      yield* files.replace(id, part, `${home}/backup`);
      expect([yield* fs.exists(part), (yield* fs.stat(`${home}/backup`)).mode & 0o777]).toEqual([false, 0o600]);
      const read = yield* Effect.scoped(
        Effect.flatMap(files.open(id, `${home}/backup`), ({ source }) =>
          Effect.all([Stream.mkUint8Array(ByteSource.content(source)), Stream.mkUint8Array(source.read(40_000, 5))]),
        ),
      );
      expect(isSame(read[0], all)).toBe(true);
      expect(isSame(read[1], all.subarray(40_000, 40_005))).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!hasSshd)(
    "are there again after the connection was lost, and not from a host with another key",
    () =>
      Effect.gen(function* () {
        const files = yield* HostFiles;
        const { trust } = yield* Hosts;
        const { id, home, breakOff } = yield* hostHere("lost");
        yield* files.home(id);
        yield* breakOff;
        // The first question may still go over the one that is just ending.
        expect(yield* Effect.retry(files.home(id), { times: 20 })).toBe(home);
        const { key } = yield* sshHost("other", { _tag: "Password", password: "" });
        yield* trust(id, key());
        expect((yield* Effect.flip(files.home(id))).message).toContain("shows another key");
      }).pipe(Effect.scoped),
  );

  it.effect("say what is missing to sign in, in words for a person", () =>
    Effect.gen(function* () {
      const files = yield* HostFiles;
      const { save, trust } = yield* Hosts;
      const code = yield* sshHost("code", {
        _tag: "Answers",
        answers: [
          ["Password: ", "tide"],
          ["Code: ", "1"],
        ],
      });
      const at = { address: "127.0.0.1" };
      const asking = yield* save(
        wanted("asking", { ...at, port: code.port, credential: kept("asking", { password: "tide" }) }),
      );
      expect(yield* Effect.flip(files.home(asking.id))).toMatchObject({ _tag: "HostUntrusted", host: "asking" });
      yield* trust(asking.id, code.key());
      expect((yield* Effect.flip(files.home(asking.id))).message).toContain("asks for more than a password");
      const plain = yield* sshHost("plain", { _tag: "Password", password: "tide" });
      const without = yield* save(wanted("without", { ...at, port: plain.port }));
      yield* trust(without.id, plain.key());
      expect((yield* Effect.flip(files.home(without.id))).message).toContain("Choose a key or a login for it");
      const wrong = yield* save(
        wanted("wrong", { ...at, port: plain.port, credential: kept("wrong", { password: "ebb" }) }),
      );
      yield* trust(wrong.id, plain.key());
      expect((yield* Effect.flip(files.home(wrong.id))).message).toContain("did not let Loft in");
    }).pipe(Effect.scoped),
  );
});
