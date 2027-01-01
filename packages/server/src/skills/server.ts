import type { McpServerName } from "@loft/domain/McpServer";
import type { NotFound } from "@loft/domain/error";
import { MANIFEST } from "@loft/domain/Skill";
import type { McpError } from "@loft/mcp/McpError";
import type { McpSkill, McpSkills } from "@loft/mcp/McpSkills";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { McpServers } from "../mcp/McpServers.ts";
import { SkillServerFailed } from "./error.ts";
import type { Tree } from "../git/Tree.ts";
import * as Folders from "./folders.ts";

const decoded = (path: string) => Option.getOrElse(PercentCode.decode(path), () => path);

/** Without the scheme and the file: `skill://office/forms/SKILL.md` is in `office/forms`. */
const folderOf = (uri: string) => {
  const path = decoded(uri.replace(/^[a-z][a-z0-9+.-]*:\/*/i, ""));
  return path.endsWith(`/${MANIFEST}`) ? path.slice(0, -MANIFEST.length - 1) : path;
};

/** The files a server lists for a skill, each checked against its digest as it is read. */
const treeOf = (
  server: McpServerName,
  skills: McpSkills,
  skill: McpSkill,
  files: NonNullable<McpSkill["files"]>,
): Tree<SkillServerFailed> => {
  const root = skill.uri.slice(0, skill.uri.lastIndexOf("/") + 1);
  const folder = folderOf(skill.uri);
  return {
    entries: files.map(({ uri }) => ({
      // One that is elsewhere keeps its whole address, which is no path a skill may have.
      path: `${folder}/${uri.startsWith(root) ? decoded(uri.slice(root.length)) : uri}`,
      kind: "file",
      isExecutable: false,
      id: uri,
    })),
    measure: () => Effect.succeed(new Map(files.map(({ uri, size }) => [uri, size]))),
    read: Effect.fnUntraced(
      function* (ids) {
        const read = yield* Effect.forEach(
          ids,
          (id) => Effect.map(skills.read(skill, id), ({ bytes }) => [id, bytes] as const),
          { concurrency: 4 },
        );
        return new Map(read);
      },
      Effect.catchTag(
        [
          "McpUnreachable",
          "McpSignInNeeded",
          "McpProtocolBroken",
          "McpRefused",
          "McpUnsupported",
          "McpStoreFailed",
          "McpSkillRejected",
        ],
        (cause) => new SkillServerFailed({ server, cause }),
      ),
    ),
  };
};

const readSkill = Effect.fnUntraced(function* (server: McpServerName, skills: McpSkills, skill: McpSkill) {
  const folder = folderOf(skill.uri);
  return skill.files === null
    ? [
        yield* Folders.describe(folder, [], null, [
          "The server generates its files each time, so Loft can't check that they stay as you approved them",
        ]),
      ]
    : yield* Folders.readSkills(treeOf(server, skills, skill, skill.files), [folder], null);
});

const connected = Effect.fnUntraced(function* (server: McpServerName) {
  const failed = (cause: McpError | NotFound) => new SkillServerFailed({ server, cause });
  const { skills } = yield* (yield* McpServers)
    .connect(server)
    .pipe(
      Effect.catchTag(
        [
          "NotFound",
          "McpUnreachable",
          "McpSignInNeeded",
          "McpProtocolBroken",
          "McpRefused",
          "McpUnsupported",
          "McpStoreFailed",
        ],
        failed,
      ),
    );
  return {
    skills,
    listed: yield* skills.list.pipe(
      Effect.catchTag(
        ["McpUnreachable", "McpSignInNeeded", "McpProtocolBroken", "McpRefused", "McpUnsupported", "McpStoreFailed"],
        failed,
      ),
    ),
  };
});

/** What a server lists, of which nothing is read yet. */
export const listSkills = Effect.fn("listSkills")(function* (server: McpServerName) {
  return (yield* connected(server)).listed;
}, Effect.scoped);

/** All skills a server has now. Those that nobody can hold it to are told with the reason. */
export const readServer = Effect.fn("readServer")(function* (server: McpServerName) {
  const { skills, listed } = yield* connected(server);
  const read = yield* Effect.forEach(listed.skills, (skill) => readSkill(server, skills, skill));
  const refused = yield* Effect.forEach(listed.leftOut, (name) =>
    Folders.describe(name, [], null, ["The server's description of it doesn't follow the rules for skills"]),
  );
  const found: ReadonlyArray<Folders.Found> = [...read.flat(), ...refused];
  return found;
}, Effect.scoped);

/** The one of a name as it is now, with its files; nothing if the server has none. */
export const readServerSkill = Effect.fn("readServerSkill")(function* (server: McpServerName, name: string) {
  const { skills, listed } = yield* connected(server);
  const skill = listed.skills.find((one) => one.name === name);
  return skill === undefined ? undefined : (yield* readSkill(server, skills, skill))[0];
}, Effect.scoped);
