import { NotFound } from "@loft/domain/error";
import { ALL_ZONES } from "@loft/domain/Zones";
import type { PluginId } from "@loft/domain/Plugin";
import * as Skill from "@loft/domain/Skill";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { KeptFile } from "./folders.ts";
import { SkillStore } from "./SkillStore.ts";
import type { StoredFile, WholeVersion } from "./SkillStore.ts";

interface Row {
  readonly skill: Skill.Skill;
  readonly files: ReadonlyArray<KeptFile>;
  readonly newerFiles: ReadonlyArray<KeptFile>;
  readonly madeAs?: string | undefined;
}

const versionOf = ({ digest, commit, description, notes }: Skill.SkillVersion): Skill.SkillVersion => ({
  digest,
  commit,
  description,
  notes,
});
const byPath = <A extends { readonly path: string }>(files: ReadonlyArray<A>) =>
  files.toSorted((one, other) => (one.path < other.path ? -1 : 1));
const storedOf =
  (skill: Skill.SkillName, isNewer: boolean) =>
  ({ path, size, isExecutable, digest }: KeptFile): StoredFile => ({
    skill,
    isNewer,
    path,
    size,
    isExecutable,
    digest,
  });

const filesOf = ({ files, newerFiles }: Row) => files.concat(newerFiles);

/** `SkillStore` in memory. Of a transaction that fails, what it was given stays. */
export const SkillStoreTest = Layer.sync(SkillStore, () => {
  const rows = new Map<Skill.SkillName, Row>();

  const get = (name: Skill.SkillName) => Effect.sync(() => rows.get(name)?.skill);
  const list = Effect.sync(() =>
    [...rows.values()].map(({ skill }) => skill).toSorted((one, other) => (one.name < other.name ? -1 : 1)),
  );
  const files = (isWanted: (name: Skill.SkillName) => boolean) =>
    Effect.sync(() =>
      byPath(
        [...rows].flatMap(([name, row]) =>
          isWanted(name) ? row.files.map(storedOf(name, false)).concat(row.newerFiles.map(storedOf(name, true))) : [],
        ),
      ),
    );
  /** What is not there is not changed. */
  const change = (name: Skill.SkillName, changed: (row: Row, now: number) => Row) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const row = rows.get(name);
      if (row !== undefined) {
        rows.set(name, changed(row, now));
      }
    });
  const put = (
    name: Skill.SkillName,
    source: Skill.SkillSource,
    version: WholeVersion,
    more: { readonly checkedAt: number | null; readonly newId?: string | undefined },
  ) =>
    Effect.map(Clock.currentTimeMillis, (updatedAt) => {
      const { checkedAt, newId } = more;
      const before = rows.get(name)?.skill;
      const skill = {
        ...(before?.projectId === undefined ? { zones: before?.zones ?? ALL_ZONES } : { projectId: before.projectId }),
        name,
        source,
        current: versionOf(version),
        newer: null,
        updatedAt,
        checkedAt,
        problem: null,
      };
      rows.set(name, { skill, files: version.files, newerFiles: [], madeAs: newId });
    });

  return SkillStore.of({
    all: Effect.all({ skills: list, files: files(() => true) }),
    list,
    credentialUsers: Effect.map(list, (all) =>
      all.flatMap(({ name, source }) =>
        source._tag === "Repository" && source.credential !== null ? [{ name, ref: source.credential }] : [],
      ),
    ),
    get,
    locked: get,
    files: (names) => files((name) => names.includes(name)),
    content: (digest) =>
      Effect.sync(() => [...rows.values()].flatMap(filesOf).find((file) => file.digest === digest)?.bytes),
    contents: (name) =>
      Effect.sync(() =>
        (rows.get(name)?.files ?? []).map(({ path, isExecutable, bytes }) => ({ path, isExecutable, bytes })),
      ),
    setScope: Effect.fnUntraced(function* (name, { projectId, zones }) {
      if (!rows.has(name)) {
        return yield* new NotFound({ entity: "Skill", id: name });
      }
      yield* change(name, (row) => {
        const { projectId: _project, zones: _zones, ...skill } = row.skill;
        return {
          ...row,
          skill: projectId === undefined ? { ...skill, zones: zones ?? ALL_ZONES } : { ...skill, projectId },
        };
      });
    }),
    add: Effect.fnUntraced(function* (name, source, version, newId) {
      if (rows.has(name)) {
        return yield* Effect.die(new Error(`There is a skill called ${name}`));
      }
      const checkedAt = Skill.placeOf(source) === undefined ? null : yield* Clock.currentTimeMillis;
      return yield* put(name, source, version, { checkedAt, newId });
    }),
    hasMadeAs: (newId) => Effect.sync(() => [...rows.values()].some(({ madeAs }) => madeAs === newId)),
    bring: Effect.fnUntraced(function* (name, version, plugin?: PluginId) {
      const source: Skill.SkillSource = { _tag: "BuiltIn", ...(plugin === undefined ? {} : { plugin }) };
      const before = rows.get(name)?.skill;
      const isSame =
        before !== undefined && Skill.isSameSource(before.source, source) && before.current.digest === version.digest;
      if (before === undefined || (before.source._tag === "BuiltIn" && !isSame)) {
        yield* put(name, source, version, { checkedAt: null });
      }
    }),
    change: (name, version) =>
      change(name, (row, updatedAt) => ({
        ...row,
        files: version.files,
        skill: { ...row.skill, current: versionOf(version), updatedAt },
      })),
    confirm: (name, version) =>
      change(name, (row) => ({
        ...row,
        newerFiles: [],
        skill: { ...row.skill, current: versionOf(version), newer: null },
      })),
    setNewer: (name, version) =>
      change(name, (row) => ({
        ...row,
        newerFiles: version?.files ?? [],
        skill: { ...row.skill, newer: version === undefined ? null : versionOf(version) },
      })),
    take: Effect.fnUntraced(function* (name) {
      if (rows.get(name)?.skill.newer === null) {
        return yield* Effect.die(new Error(`No version of ${name} waits`));
      }
      return yield* change(name, ({ skill, newerFiles, ...row }, updatedAt) => ({
        ...row,
        files: newerFiles,
        newerFiles: [],
        skill: { ...skill, current: skill.newer ?? skill.current, newer: null, updatedAt },
      }));
    }),
    noteChecked: (names, problem) =>
      Effect.forEach(
        names,
        (name) => change(name, (row, checkedAt) => ({ ...row, skill: { ...row.skill, checkedAt, problem } })),
        { discard: true },
      ),
    remove: (name) => Effect.sync(() => void rows.delete(name)),
  });
});
