import * as Match from "effect/Match";
import * as Schema from "effect/Schema";

import { EntityScope } from "./EntityScope.ts";
import { SharedCredentialRef } from "./Credential.ts";
import { groupOf, SKILL } from "./Equipment.ts";
import { nameIn } from "./limits.ts";
import type { NameShape } from "./limits.ts";
import { McpProblem, McpServerName } from "./McpServer.ts";
import { PluginId } from "./Plugin.ts";

export const SKILL_NAME: NameShape = {
  pattern: "[a-z0-9]+(?:-[a-z0-9]+)*",
  maxLength: 64,
  title: "Use lowercase letters, digits and single hyphens",
};
/** By the rules of https://agentskills.io/specification. Settings, agents and paths name a skill by it. */
export const SkillName = nameIn(SKILL_NAME).pipe(Schema.brand("SkillName"));
export type SkillName = typeof SkillName.Type;
export const isSkillName = Schema.is(SkillName);

/** A skill as messages call it: one's own, or one that an MCP server has. */
export interface CalledSkill {
  readonly server: McpServerName | null;
  readonly name: string;
}
/** What links have: `forms`, or `office/forms` for one of a server. */
export const skillIdOf = ({ server, name }: CalledSkill): string => (server === null ? name : `${server}/${name}`);
export function calledSkillOf(id: string): CalledSkill {
  const cut = id.indexOf("/");
  return cut === -1
    ? { server: null, name: id }
    : { server: McpServerName.make(id.slice(0, cut)), name: id.slice(cut + 1) };
}
/** Its folder among the files of a project. No skill of one's own can be called like one of a server. */
export const skillFolderOf = (id: string): string => id.replace("/", ".");

export const MAX_DESCRIPTION = 1024;
export const MAX_COMPATIBILITY = 500;
/** What one skill may have in all. */
export const MAX_SKILL_SIZE = 20 * 1024 * 1024;
export const MAX_SKILL_FILES = 500;

/** The file every skill has, with its name, its description and the instructions. */
export const MANIFEST = "SKILL.md";

/**
 * Where a git repository is: with `https`, `http` or `ssh`, also as `git@host:path`. An address with a password in it is
 * refused, as addresses are stored and shown: that belongs into a credential.
 */
export const RepositoryUrl = Schema.String.check(
  Schema.isPattern(
    /^(?:https?:\/\/[^\s@/?#-][^\s@/?#]*\/[^\s?#]+|ssh:\/\/(?:[\w.][\w.-]*@)?[\w.[][^\s@/?#]*\/[^\s?#]+|[\w.][\w.-]*@[\w.][\w.-]*:[^\s:-]\S*)$/,
    {
      message:
        "This is no address of a repository, such as https://host/path or git@host:path. A password or a token goes into a credential.",
    },
  ),
);

/** A branch or a tag, as git allows them. */
export const RepositoryRef = Schema.String.check(
  Schema.isPattern(/^(?![-/.])(?!.*(?:\.\.|\/\/|@\{|\.lock$|[/.]$))[^\s~^:?*[\\]+$/, {
    message: "This is no name of a branch or a tag",
  }),
);

/** A path within a repository, without slashes at its ends; empty for the repository itself. */
export const RepositoryFolder = Schema.String.check(
  Schema.isPattern(/^(?:(?!\.{1,2}(?:\/|$))[^/\\]+(?:\/(?!\.{1,2}(?:\/|$))[^/\\]+)*)?$/, {
    message: "This is no path of a folder in a repository",
  }),
);

export const RepositoryPlace = Schema.TaggedStruct("Repository", {
  url: RepositoryUrl,
  /** Without one, the branch the repository says is the main one. */
  ref: Schema.NullOr(RepositoryRef),
  folder: RepositoryFolder,
  credential: Schema.NullOr(SharedCredentialRef),
});
export type RepositoryPlace = typeof RepositoryPlace.Type;

/** A repository, and as whom it is read. */
export const RepositoryAddress = Schema.Struct({
  url: RepositoryPlace.fields.url,
  credential: RepositoryPlace.fields.credential,
});
export type RepositoryAddress = typeof RepositoryAddress.Type;

/** What a repository can be looked at by. */
export const RepositoryRefs = Schema.Struct({
  /** The branch that it says is the main one, unless it says none. */
  main: Schema.NullOr(Schema.String),
  branches: Schema.Array(Schema.String),
  /** The newest version first, as far as their names say that. */
  tags: Schema.Array(Schema.String),
});
export type RepositoryRefs = typeof RepositoryRefs.Type;

export const SkillsFolder = Schema.Struct({
  /** Empty for the repository itself. */
  path: Schema.String,
  /** How many are found by looking there. */
  skills: Schema.Int,
});
export type SkillsFolder = typeof SkillsFolder.Type;

export const RepositoryFolders = Schema.Struct({
  /** Without those within a skill, by their paths. */
  folders: Schema.Array(SkillsFolder),
  /** Whether there are more, none of which has skills. */
  isCut: Schema.Boolean,
});
export type RepositoryFolders = typeof RepositoryFolders.Type;

/** Where a person looks for skills. */
export const SkillPlace = Schema.Union([RepositoryPlace, Schema.TaggedStruct("Server", { server: McpServerName })]);
export type SkillPlace = typeof SkillPlace.Type;
export const encodeSkillPlaceJson = Schema.encodeSync(Schema.fromJsonString(SkillPlace));

/** Where a skill is from, and where newer versions of it are looked for. */
export const SkillSource = Schema.Union([
  /** Written here or uploaded: people change it here. */
  Schema.TaggedStruct("Own", {}),
  /** Comes with Loft or with one of its plugins, and changes with it. */
  Schema.TaggedStruct("BuiltIn", { plugin: Schema.optionalKey(PluginId) }),
  /** `folder` is the skill's own. */
  RepositoryPlace,
  Schema.TaggedStruct("Server", {
    server: McpServerName,
    /** Of the folder of the skill, as the server names it. */
    folder: Schema.String,
  }),
]);
export type SkillSource = typeof SkillSource.Type;
export const isSameSource = Schema.toEquivalence(SkillSource);

/** Where a skill is from that was found in this folder of a place. Without a place, it was uploaded. */
export const sourceIn = (place: SkillPlace | undefined, folder: string): SkillSource =>
  place === undefined ? { _tag: "Own" } : { ...place, folder };

/** Where to look for newer versions, the same for all skills from there; nowhere for one that is changed here. */
export const placeOf: (source: SkillSource) => SkillPlace | undefined = Match.valueTags({
  Own: () => undefined,
  BuiltIn: () => undefined,
  Repository: (source): SkillPlace => ({ ...source, folder: "" }),
  Server: ({ server }): SkillPlace => ({ _tag: "Server", server }),
});

/** The folder it has there. */
export const folderOf: (source: SkillSource) => string | undefined = Match.valueTags({
  Own: () => undefined,
  BuiltIn: () => undefined,
  Repository: ({ folder }) => folder,
  Server: ({ folder }) => folder,
});

/** Skills that were taken from one place: a repository with its branch, or an MCP server. */
export interface SkillGroup {
  /** What settings call all of them. */
  readonly key: string;
  readonly name: string;
  /** Where that is, beside its name. */
  readonly at: string;
}

/** `git@github.com:tides/skills.git` and `https://github.com/tides/skills` are the same. */
const whereIs = (url: string): { readonly host: string; readonly path: string } => {
  const [, host = "", path = ""] =
    /^https?:\/\/([^/]+)\/(.+)$/i.exec(url) ??
    /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(url) ??
    /^[^@/]+@([^:]+):(.+)$/.exec(url) ??
    [];
  return {
    host: host.toLowerCase().replace(/:(?:80|443)$/, ""),
    path: path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, ""),
  };
};

/**
 * The group that a skill is in by where it is from; none if it was written here, uploaded or comes with a plugin. With
 * which credential a repository is read makes no other group of it.
 */
export const groupFrom: (source: SkillSource) => SkillGroup | undefined = Match.valueTags({
  Own: () => undefined,
  BuiltIn: () => undefined,
  Repository: ({ url, ref }) => {
    const { host, path } = whereIs(url);
    const at = ref === null ? "" : `@${ref}`;
    return {
      key: groupOf(SKILL, `${host}/${path}${at}`.replaceAll("*", "%2A")),
      name: path,
      at: [host, ref ?? ""].filter((part) => part !== "").join(" · "),
    };
  },
  Server: ({ server }) => ({ key: groupOf(SKILL, server), name: server, at: "MCP server" }),
});

/** Where it is from, on one line. */
export const describeSource = (source: SkillSource, called: (server: string) => string = (name) => name): string =>
  Match.valueTags(source, {
    Own: () => "Written here or uploaded",
    BuiltIn: ({ plugin }) => (plugin === undefined ? "Comes with Loft" : `Comes with the plugin ${plugin}`),
    Repository: ({ url, folder, ref }) =>
      [url.replace(/^\w+:\/\//, "").replace(/\.git$/, ""), folder, ref ?? ""].filter((part) => part !== "").join(" · "),
    Server: ({ server }) => `The MCP server ${called(server)}`,
  });

export const SkillFile = Schema.Struct({
  /** From the folder of the skill. */
  path: Schema.String,
  size: Schema.Int,
  isExecutable: Schema.Boolean,
  /** SHA-256 of what is in it, by which it is read. */
  digest: Schema.String,
});
export type SkillFile = typeof SkillFile.Type;

/** A state of a skill. */
export const SkillVersion = Schema.Struct({
  /** Of all its files together: what a person looked at is what they take. */
  digest: Schema.String,
  /** The commit it is from. */
  commit: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** What a person should know of it, such as characters that nobody sees. */
  notes: Schema.Array(Schema.String),
});
export type SkillVersion = typeof SkillVersion.Type;

/** A skill of this server. Whether agents have it is said by the settings (`equipment`). */
export const Skill = Schema.Struct({
  ...EntityScope.fields,
  name: SkillName,
  source: SkillSource,
  current: SkillVersion,
  /** One that was found since, and waits for the person to look at it. */
  newer: Schema.NullOr(SkillVersion),
  updatedAt: Schema.Finite,
  /** When a newer version was looked for last. */
  checkedAt: Schema.NullOr(Schema.Finite),
  /** Why the last look for a newer version gave none. */
  problem: Schema.NullOr(Schema.String),
});
export type Skill = typeof Skill.Type;

export const SkillFiles = Schema.Struct({ current: Schema.Array(SkillFile), newer: Schema.Array(SkillFile) });
export type SkillFiles = typeof SkillFiles.Type;

/** A skill in the place a person looked at. */
export const FoundSkill = Schema.Struct({
  /** Its folder there, which tells it from the others. */
  folder: Schema.String,
  /** As its `SKILL.md` has it, so it may break the rules; empty if there is none. */
  name: Schema.String,
  ...SkillVersion.fields,
  files: Schema.Array(SkillFile),
  /** Why it cannot be imported. */
  problems: Schema.Array(Schema.String),
});
export type FoundSkill = typeof FoundSkill.Type;

export const OfferId = Schema.String.pipe(Schema.brand("OfferId"));
export type OfferId = typeof OfferId.Type;

/** What was found, kept for a while so that a person imports what they saw. */
export const SkillOffer = Schema.Struct({ id: OfferId, skills: Schema.Array(FoundSkill) });
export type SkillOffer = typeof SkillOffer.Type;

/** A skill as somebody has seen it, by the digest of the version in use. */
const SeenSkill = Schema.Struct({ name: SkillName, digest: Schema.String });

/** What a person wants of a place from now on, of what they were shown there. */
export const ChooseSkills = Schema.Struct({
  ...EntityScope.fields,
  offerId: OfferId,
  add: Schema.Array(Schema.Struct({ folder: Schema.String, name: SkillName })),
  /** These get the version that was shown. */
  update: Schema.Array(SeenSkill),
  remove: Schema.Array(SeenSkill),
});
export type ChooseSkills = typeof ChooseSkills.Type;

export const WriteSkill = Schema.Struct({
  ...EntityScope.fields,
  name: SkillName,
  description: Schema.NonEmptyString.check(Schema.isMaxLength(MAX_DESCRIPTION)),
  instructions: Schema.String,
});
export type WriteSkill = typeof WriteSkill.Type;

export const EditSkill = Schema.Struct({
  /** The version that was changed: another person's or page's change is not written over. */
  digest: Schema.String,
  /** The new texts of files; without one, the file is removed. */
  changes: Schema.Array(Schema.Struct({ path: Schema.String, text: Schema.NullOr(Schema.String) })),
});
export type EditSkill = typeof EditSkill.Type;

/** A skill that an MCP server offers. All of it is the server's word, which nobody has looked at. */
export const ServerSkill = Schema.Struct({ name: SkillName, description: Schema.String });
export type ServerSkill = typeof ServerSkill.Type;

/** What an MCP server has for messages to call. */
export const ServerSkills = Schema.Struct({
  skills: Schema.Array(ServerSkill),
  /** How many more it has that cannot be called, as nobody could check them or they break the rules for skills. */
  leftOut: Schema.Int,
  /** Why it did not say. */
  problem: Schema.NullOr(McpProblem),
});
export type ServerSkills = typeof ServerSkills.Type;
