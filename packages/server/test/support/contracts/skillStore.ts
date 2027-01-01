import { credentialRefOf } from "@loft/domain/Credential";
import { NO_ZONE, ALL_ZONES } from "@loft/domain/Zones";
import { PluginId } from "@loft/domain/Plugin";
import { SkillName } from "@loft/domain/Skill";
import type { SkillSource } from "@loft/domain/Skill";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { SkillStore } from "../../../src/skills/SkillStore.ts";
import type { WholeVersion } from "../../../src/skills/SkillStore.ts";

let made = 0;
/** One that no other test has. */
export const newName = () => SkillName.make(`skill${(made += 1)}`);

/** A version with these texts in its files, each a digest of its own. */
export const versionOf = (digest: string, texts: Readonly<Record<string, string>>): WholeVersion => ({
  digest,
  commit: `commit of ${digest}`,
  description: `Does ${digest}`,
  notes: [`note on ${digest}`],
  files: Object.entries(texts).map(([path, text]) => {
    const bytes = new TextEncoder().encode(text);
    return { path, bytes, size: bytes.length, isExecutable: path.endsWith(".sh"), digest: `${digest}/${path}` };
  }),
});
export const OWN: SkillSource = { _tag: "Own" };
const from = (credential: string | null): SkillSource => ({
  _tag: "Repository",
  url: "https://example.com/skills",
  ref: null,
  folder: "tides",
  credential: credential === null ? null : credentialRefOf(credential),
});

/** What a store of skills promises, wherever it keeps them. */
export const skillStoreContract = <E>(where: Layer.Layer<SkillStore, E>) => {
  layer(where)("a store of skills", (it) => {
    const there = Effect.fnUntraced(function* (name: SkillName) {
      const store = yield* SkillStore;
      const all = yield* store.files([name]);
      return {
        skill: yield* Effect.flatMap(store.get(name), Effect.fromNullishOr),
        current: all.filter(({ isNewer }) => !isNewer).map(({ path }) => path),
        newer: all.filter(({ isNewer }) => isNewer).map(({ path }) => path),
      };
    });

    it.effect("keeps availability separate from the version and files", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const name = newName();
        yield* store.add(name, OWN, versionOf(name, { "SKILL.md": "one" }));
        expect((yield* store.get(name))?.zones).toEqual(ALL_ZONES);
        yield* store.setScope(name, { zones: NO_ZONE });
        yield* store.change(name, versionOf(`${name}+`, { "SKILL.md": "two" }));
        expect((yield* store.list).find((one) => one.name === name)?.zones).toEqual(NO_ZONE);
      }),
    );

    it.effect("has one for a name, with its files by their paths", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const [name, other] = [newName(), newName()];
        const version = versionOf(name, { "b.sh": "run", "SKILL.md": "read", "a/z.md": "deep" });
        yield* store.add(name, OWN, version, "00000000-0000-4000-8000-000000000001");
        yield* store.add(other, from(null), versionOf(other, {}));
        const { files: _files, ...said } = version;
        const { skill } = yield* there(name);
        expect(skill).toMatchObject({ name, source: OWN, current: said, newer: null, problem: null, checkedAt: null });
        expect(yield* store.locked(name)).toEqual(skill);
        expect(yield* store.files([name])).toEqual([
          { skill: name, isNewer: false, path: "SKILL.md", size: 4, isExecutable: false, digest: `${name}/SKILL.md` },
          { skill: name, isNewer: false, path: "a/z.md", size: 4, isExecutable: false, digest: `${name}/a/z.md` },
          { skill: name, isNewer: false, path: "b.sh", size: 3, isExecutable: true, digest: `${name}/b.sh` },
        ]);
        // It was looked at just now, where it is from.
        expect((yield* there(other)).skill.checkedAt).not.toBeNull();
        const names = (yield* store.list).map((one) => one.name).filter((one) => one === name || one === other);
        expect(names).toEqual([name, other].toSorted());
        expect((yield* Effect.exit(store.add(name, OWN, version)))._tag).toBe("Failure");
        expect(yield* store.get(newName())).toBeUndefined();
      }),
    );

    it.effect("knows which request made one, and which are looked for with a credential", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const [name, open] = [newName(), newName()];
        const newId = "00000000-0000-4000-8000-000000000002";
        const before = yield* store.hasMadeAs(newId);
        yield* store.add(name, from("forge"), versionOf(name, {}), newId);
        yield* store.add(open, from(null), versionOf(open, {}));
        const users = (yield* store.credentialUsers).filter((user) => user.name === name || user.name === open);
        expect([before, yield* store.hasMadeAs(newId)]).toEqual([false, true]);
        expect(users).toEqual([{ name, ref: credentialRefOf("forge") }]);
      }),
    );

    it.effect("reads what is in a file of either version, until no skill has it", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const name = newName();
        yield* store.add(name, OWN, versionOf(name, { "SKILL.md": "one", "run.sh": "go" }));
        yield* store.setNewer(name, versionOf(`${name}+`, { "SKILL.md": "two" }));
        const read = (digest: string) =>
          Effect.map(store.content(digest), (bytes) => bytes && new TextDecoder().decode(bytes));
        const both = [yield* read(`${name}/SKILL.md`), yield* read(`${name}+/SKILL.md`)];
        const contents = (yield* store.contents(name)).toSorted((one, other) => (one.path < other.path ? -1 : 1));
        yield* store.remove(name);
        expect(both).toEqual(["one", "two"]);
        expect(contents.map(({ path, isExecutable }) => [path, isExecutable])).toEqual([
          ["SKILL.md", false],
          ["run.sh", true],
        ]);
        expect(yield* read(`${name}/SKILL.md`)).toBeUndefined();
        expect(yield* store.get(name)).toBeUndefined();
      }),
    );

    it.effect("has one version wait beside the one in use, and puts it in its place", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const name = newName();
        yield* store.add(name, from(null), versionOf("first", { "SKILL.md": "one", "goes.md": "old" }));
        yield* store.setNewer(name, versionOf("second", { "SKILL.md": "two", "never.md": "x" }));
        yield* store.setNewer(name, versionOf("third", { "SKILL.md": "three", "comes.md": "new" }));
        const waiting = yield* there(name);
        yield* store.take(name);
        const taken = yield* there(name);
        const again = yield* Effect.exit(store.take(name));
        expect(waiting.skill).toMatchObject({ current: { digest: "first" }, newer: { digest: "third" } });
        expect([waiting.current, waiting.newer]).toEqual([
          ["SKILL.md", "goes.md"],
          ["SKILL.md", "comes.md"],
        ]);
        expect(taken.skill).toMatchObject({ current: { digest: "third", commit: "commit of third" }, newer: null });
        expect([taken.current, taken.newer]).toEqual([["SKILL.md", "comes.md"], []]);
        expect(again._tag).toBe("Failure");
      }),
    );

    it.effect("has none wait once the files in use are confirmed, or there is nothing newer", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const name = newName();
        yield* store.add(name, from(null), versionOf("first", { "SKILL.md": "one" }));
        yield* store.setNewer(name, versionOf("second", { "SKILL.md": "two" }));
        yield* store.confirm(name, { ...versionOf("first", {}), commit: "later" });
        const confirmed = yield* there(name);
        yield* store.setNewer(name, versionOf("second", { "SKILL.md": "two" }));
        yield* store.setNewer(name, undefined);
        const none = yield* there(name);
        expect(confirmed.skill).toMatchObject({ current: { digest: "first", commit: "later" }, newer: null });
        for (const { skill, current, newer } of [confirmed, none]) {
          expect([skill.newer, current, newer]).toEqual([null, ["SKILL.md"], []]);
        }
      }),
    );

    it.effect("changes the version in use, and leaves the others alone", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const [name, other] = [newName(), newName()];
        yield* store.add(name, OWN, versionOf("mine", { "SKILL.md": "one", "goes.md": "x" }));
        yield* store.add(other, OWN, versionOf("theirs", { "SKILL.md": "one" }));
        yield* store.change(name, versionOf("mine again", { "SKILL.md": "two" }));
        const changed = yield* there(name);
        expect(changed.skill.current.digest).toBe("mine again");
        expect(changed.current).toEqual(["SKILL.md"]);
        expect((yield* there(other)).skill.current.digest).toBe("theirs");
      }),
    );

    it.effect("keeps what was wrong with the last look, for those that were looked for", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const [name, other] = [newName(), newName()];
        yield* store.add(name, OWN, versionOf(name, {}));
        yield* store.add(other, OWN, versionOf(other, {}));
        yield* store.noteChecked([name], "It is gone");
        const wrong = (yield* there(name)).skill;
        yield* store.noteChecked([name], null);
        expect([wrong.problem, wrong.checkedAt === null]).toEqual(["It is gone", false]);
        expect((yield* there(name)).skill.problem).toBeNull();
        expect((yield* there(other)).skill).toMatchObject({ problem: null, checkedAt: null });
      }),
    );

    it.effect("has what comes with Loft or a plugin as that has it now, and a person's own in its place", () =>
      Effect.gen(function* () {
        const store = yield* SkillStore;
        const [name, own] = [newName(), newName()];
        const plugin = PluginId.make("harbour");
        yield* store.bring(name, versionOf("first", { "SKILL.md": "one", "goes.md": "x" }));
        const first = yield* there(name);
        yield* store.setScope(name, { zones: NO_ZONE });
        yield* store.bring(name, versionOf("second", { "SKILL.md": "two" }), plugin);
        const second = yield* there(name);
        yield* store.add(own, OWN, versionOf("mine", { "SKILL.md": "mine" }));
        yield* store.bring(own, versionOf("first", { "SKILL.md": "one" }), plugin);
        expect(first.skill).toMatchObject({ source: { _tag: "BuiltIn" }, current: { digest: "first" } });
        expect(first.skill.source).not.toHaveProperty("plugin");
        expect(second.skill).toMatchObject({ source: { _tag: "BuiltIn", plugin }, current: { digest: "second" } });
        expect(second.skill.zones).toEqual(NO_ZONE);
        expect(second.current).toEqual(["SKILL.md"]);
        expect((yield* there(own)).skill).toMatchObject({ source: OWN, current: { digest: "mine" } });
      }),
    );
  });
};
