import type { EntityScope } from "@loft/domain/EntityScope";
import { oncePerMoment } from "@loft/database/Moment";
import { rejectable } from "@loft/database/statements";
import { asked, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import type { PluginId } from "@loft/domain/Plugin";
import * as Skill from "@loft/domain/Skill";
import { SKILLS } from "@loft/domain/Updatable";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import type * as Digest from "effect/crypto/Digest";

import { Catalog } from "../catalog/Catalog.ts";
import { AllUpdates } from "../updates/AllUpdates.ts";
import { Instances } from "../equipment/Instances.ts";
import { InstanceNamesLive } from "../catalog/InstanceNamesLive.ts";
import { GitRemotesLive } from "../git/GitRemotesLive.ts";
import type { Tree } from "../git/Tree.ts";
import { McpServers } from "../mcp/McpServers.ts";
import { readArchive, startsAsProgram } from "./archive.ts";
import { CalledSkillStoreLive } from "./CalledSkillStoreLive.ts";
import { makeChoosing } from "./choosing.ts";
import { explain } from "./error.ts";
import type { SkillSourceError } from "./error.ts";
import * as Folders from "./folders.ts";
import { writeManifest } from "./manifest.ts";
import { instanceOf, makeOfferedSkills } from "./offeredSkills.ts";
import { makeRepositories } from "./repositories.ts";
import { readServer } from "./server.ts";
import { fileOf, makeSkillOffers } from "./skillOffers.ts";
import { Skills } from "./Skills.ts";
import { SkillStore } from "./SkillStore.ts";
import { SkillStoreLive } from "./SkillStoreLive.ts";
import { makeSkillUpdates, skillUpdates } from "./skillUpdates.ts";

const MAX_FOUND = 200;
const CHECKED_EVERY = Duration.days(1);

const encoder = new TextEncoder();

const missing = (name: string) => new NotFound({ entity: "Skill", id: name });
const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });
const unavailable = (error: SkillSourceError) =>
  Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: explain(error) }));

/** One that is only instructions. */
const written = (input: Skill.WriteSkill) =>
  Folders.describe(
    input.name,
    [{ path: Skill.MANIFEST, isExecutable: false, bytes: encoder.encode(writeManifest(input)) }],
    null,
  );

const foldersIn = Effect.fnUntraced(function* ({ entries }: Tree<unknown>, within: string) {
  const folders = Folders.skillFolders(entries, within);
  return folders.length > MAX_FOUND
    ? yield* invalid(
        `There are ${folders.length} skills, and ${MAX_FOUND} is the most at once. Name a folder with fewer.`,
      )
    : folders;
});

export const makeSkills = Effect.fn("makeSkills")(function* () {
  const store = yield* SkillStore;
  const atomically = yield* makeAtomically();
  const servers = yield* McpServers;
  const repositories = yield* makeRepositories();
  const offers = yield* makeSkillOffers();
  const checkPlacesOf = yield* makeSkillUpdates();
  const provided = Effect.provideContext(yield* Effect.context<Digest.Digest | McpServers>());

  /** Those of plugins that run. The others stay stored, and are not there for anybody. */
  const brought = new Map<Skill.SkillName, PluginId>();
  const isThere = ({ name, source }: Skill.Skill) =>
    source._tag !== "BuiltIn" || source.plugin === undefined || brought.get(name) === source.plugin;
  const stored = oncePerMoment(() => orDieAway(asked(store.list)));
  const list = Effect.map(stored(undefined), (all) => all.filter(isThere));
  const there = Effect.fnUntraced(function* (name: Skill.SkillName) {
    return (yield* asked(store.get(name))) ?? (yield* missing(name));
  });
  /** The same within a transaction, until that ends. */
  const held = Effect.fnUntraced(function* (name: Skill.SkillName) {
    return (yield* store.locked(name)) ?? (yield* missing(name));
  });

  const add = Effect.fnUntraced(function* (
    name: Skill.SkillName,
    source: Skill.SkillSource,
    found: Folders.Found,
    scope: EntityScope,
    newId?: string,
  ) {
    if ((yield* store.get(name)) !== undefined) {
      return yield* new Rejected({
        reason: { _tag: "NameTaken" },
        detail: `A skill called ${name} already exists. Choose another name.`,
      });
    }
    yield* store.add(name, source, found, newId);
    if (scope.projectId !== undefined || scope.zones !== undefined) {
      yield* Effect.catchTag(store.setScope(name, scope), "NotFound", (error) => Effect.fail(invalid(error.message)));
    }
  });

  /** Has the version that a person looked at in use, under the name that the skill was given. */
  const renew = Effect.fnUntraced(function* (name: Skill.SkillName, found: Folders.Found) {
    const { current } = yield* held(name);
    if (current.digest === found.digest) {
      yield* store.confirm(name, found);
    } else {
      yield* store.setNewer(name, found);
      yield* store.take(name);
    }
    yield* store.noteChecked([name], null);
  });

  const { choose, remove } = yield* makeChoosing({ offers, add, renew });

  yield* (yield* Instances).register({ list: Effect.map(list, (all) => all.map(instanceOf)) });

  const credentialUsers = orDieAway(asked(store.credentialUsers));

  const setScope = Effect.fn("Skills.setScope")(store.setScope, rejectable, atomically, orDieAway);

  const filesInSkills: Skills["Service"]["files"] = Effect.fn("Skills.files")(function* (name) {
    yield* there(name);
    const files = yield* asked(store.files([name]));
    return {
      current: files.filter(({ isNewer }) => !isNewer).map(fileOf),
      newer: files.filter(({ isNewer }) => isNewer).map(fileOf),
    };
  }, orDieAway);

  const content: Skills["Service"]["content"] = Effect.fn("Skills.content")(function* (digest, offerId) {
    const shown = offerId === undefined ? undefined : yield* offers.content(offerId, digest);
    return shown ?? (yield* asked(store.content(digest))) ?? (yield* missing(`file ${digest}`));
  }, orDieAway);

  const serversInSkills = Effect.map(servers.list, (all) => all.map(({ name }) => name));

  const refs: Skills["Service"]["refs"] = Effect.fn("Skills.refs")(
    (repository) => repositories.refs(repository),
    Effect.catchTag(["RepositoryFailed", "CredentialUnfit"], unavailable),
  );

  const foldersInSkills: Skills["Service"]["folders"] = Effect.fn("Skills.folders")(
    (repository) => repositories.folders(repository),
    Effect.catchTag(["RepositoryFailed", "CredentialUnfit"], unavailable),
  );

  const look: Skills["Service"]["look"] = Effect.fn("Skills.look")(
    function* (place) {
      if (place._tag === "Server") {
        return yield* offers.make({ place, skills: yield* readServer(place.server) });
      }
      const tree = yield* repositories.tree(place);
      const folders = yield* foldersIn(tree, place.folder);
      return yield* offers.make({ place, skills: yield* Folders.readSkills(tree, folders, tree.commit) });
    },
    Effect.scoped,
    Effect.catchTag(["RepositoryFailed", "CredentialUnfit", "SkillServerFailed"], unavailable),
    provided,
  );

  const unpack = Effect.fn("Skills.unpack")(
    function* (archive: Uint8Array) {
      const tree = yield* readArchive(archive);
      const skills = yield* Folders.readSkills(tree, yield* foldersIn(tree, ""), null);
      return yield* offers.make({ place: undefined, skills });
    },
    Effect.catchTag("ArchiveFailed", unavailable),
    provided,
  );

  const bring: Skills["Service"]["bring"] = Effect.fn("Skills.bring")(function* (plugin, skill) {
    yield* orDieAway(atomically(store.bring(skill.name, yield* provided(written(skill)), plugin)));
    yield* Effect.acquireRelease(
      Effect.sync(() => brought.set(skill.name, plugin)),
      () => Effect.sync(() => brought.delete(skill.name)),
    );
  });

  const hasMadeAs = Effect.fn("Skills.hasMadeAs")((newId: string) => orDieAway(asked(store.hasMadeAs(newId))));

  const write: Skills["Service"]["write"] = Effect.fn("Skills.write")(
    function* (input, newId) {
      const found = yield* written(input);
      return found.problems.length > 0
        ? yield* invalid(found.problems.join(". "))
        : yield* add(input.name, { _tag: "Own" }, found, input, newId);
    },
    rejectable,
    atomically,
    orDieAway,
    provided,
  );

  const edit: Skills["Service"]["edit"] = Effect.fn("Skills.edit")(
    function* (name, { digest, changes }) {
      const skill = yield* held(name);
      if (skill.source._tag !== "Own") {
        return yield* invalid("Only skills written here can be edited here");
      }
      const files = new Map((yield* store.contents(name)).map((file) => [file.path, file]));
      for (const { path, text } of changes) {
        if (text === null) {
          files.delete(path);
        } else {
          const bytes = encoder.encode(text);
          const isExecutable = files.get(path)?.isExecutable === true || startsAsProgram(bytes);
          files.set(path, { path, isExecutable, bytes });
        }
      }
      // As if it came from outside, so that the same rules hold.
      const found = yield* Folders.readContents(name, [...files.values()]);
      if (skill.current.digest !== digest) {
        // It is so already if the same request came twice.
        return found.digest === skill.current.digest
          ? undefined
          : yield* invalid("The skill was changed in the meantime. Open it again.");
      }
      return found.problems.length > 0 ? yield* invalid(found.problems.join(". ")) : yield* store.change(name, found);
    },
    atomically,
    orDieAway,
    provided,
  );

  const check: Skills["Service"]["check"] = Effect.fn("Skills.check")(function* (name) {
    const group = Skill.groupFrom((yield* there(name)).source)?.key;
    yield* checkPlacesOf(
      (skill) => skill.name === name || (group !== undefined && Skill.groupFrom(skill.source)?.key === group),
    );
  }, orDieAway);

  const checkAll = orDieAway(checkPlacesOf(() => true));

  const takeNewer: Skills["Service"]["takeNewer"] = Effect.fn("Skills.takeNewer")(
    function* (before) {
      const skill = yield* store.locked(before.name);
      if (
        skill === undefined ||
        !Skill.isSameSource(skill.source, before.source) ||
        skill.current.digest !== before.current.digest ||
        skill.newer === null ||
        skill.newer.digest !== before.newer?.digest ||
        skill.newer.notes.length > 0 ||
        skill.problem !== null
      ) {
        return yield* invalid("The skill changed. Check again.");
      }
      yield* store.take(skill.name);
    },
    atomically,
    orDieAway,
  );

  const checkDue = Effect.gen(function* () {
    const due = (yield* Clock.currentTimeMillis) - Duration.toMillis(CHECKED_EVERY);
    yield* checkPlacesOf(({ checkedAt }) => checkedAt === null || checkedAt < due);
  }).pipe(orDieAway);

  const chooseInSkills = Effect.fn("Skills.choose")(choose, rejectable, atomically, orDieAway);

  const removeInSkills = Effect.fn("Skills.remove")(remove, atomically, orDieAway);

  const { offered, offeredFiles } = yield* makeOfferedSkills(list);

  return Skills.of({
    list,
    credentialUsers,
    setScope,
    files: filesInSkills,
    content,
    servers: serversInSkills,
    refs,
    folders: foldersInSkills,
    look,
    unpack,
    bring,
    hasMadeAs,
    write,
    edit,
    check,
    checkAll,
    takeNewer,
    checkDue,
    choose: chooseInSkills,
    remove: removeInSkills,
    offered,
    offeredFiles,
  });
});

/** With a look for newer versions of what is due, at the start and then every hour. */
export const SkillsLive = Layer.effect(
  Skills,
  Effect.gen(function* () {
    const own = yield* orDieAway(makeSkills());
    const catalog = yield* Catalog;
    yield* (yield* AllUpdates).add(skillUpdates(own, catalog));
    yield* Effect.gen(function* () {
      if ((yield* catalog.settings).updates?.kinds?.[SKILLS] !== "off") {
        yield* own.checkDue;
      }
    }).pipe(
      // BOUNDARY: A failed background check is logged and must not stop later checks for skill updates.
      Effect.catchCause((cause) => Effect.logError("Newer versions of skills were not looked for", cause)),
      Effect.repeat(Schedule.spaced(Duration.hours(1))),
      Effect.forkScoped,
    );
    return own;
  }),
).pipe(Layer.provide(Layer.mergeAll(SkillStoreLive, CalledSkillStoreLive, GitRemotesLive, InstanceNamesLive)));
