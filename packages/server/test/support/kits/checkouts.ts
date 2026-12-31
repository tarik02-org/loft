import { EnvironmentPrograms } from "../../../src/environments/EnvironmentPrograms.ts";
import { Folders } from "../../../src/folders/Folders.ts";
import { environment, zone } from "../loft/acting.ts";
import type { Environment } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

const IDENTITY = ["-c", "user.name=a", "-c", "user.email=a@b.example", "-c", "commit.gpgsign=false"];

/** A machine in a zone of its own, on which a test makes repositories. */
export const machine = Effect.gen(function* () {
  const env = yield* environment((yield* zone).id);
  const fs = yield* FileSystem.FileSystem;
  // As git says it: the folder for temporary files may be a link.
  const cwd = yield* fs.realPath(env.cwd);
  const { print } = yield* EnvironmentPrograms;
  const git = Effect.fnUntraced(function* (folder: string, ...argv: ReadonlyArray<string>) {
    const { exitCode, error } = yield* print(env, ["git", ...IDENTITY, ...argv], {
      cwd: folder,
      timeout: Duration.seconds(10),
      maxSize: 10_000,
    });
    if (exitCode !== 0) {
      return yield* Effect.die(new Error(`git ${argv.join(" ")}: ${error}`));
    }
    return undefined;
  });
  const write = (path: string, text: string) => fs.writeFileString(`${cwd}/${path}`, text);
  /** On `main`, with one commit. */
  const repository = Effect.fnUntraced(function* (name: string) {
    yield* fs.makeDirectory(`${cwd}/${name}/src`, { recursive: true });
    yield* git(`${cwd}/${name}`, "init", "-q", "-b", "main");
    yield* write(`${name}/src/a.ts`, "one\ntwo\nthree\n");
    yield* write(`${name}/src/old.ts`, "all\nof\nthis\nstays\nas\nit\nis\n");
    yield* write(`${name}/gone.ts`, "x\n");
    yield* git(`${cwd}/${name}`, "add", ".");
    yield* git(`${cwd}/${name}`, "commit", "-qm", "first");
    return `${cwd}/${name}`;
  });
  return { env, cwd, git, write, repository, fs };
});

/** Has a project work in a repository, as a person says. */
export const add = Effect.fnUntraced(function* (id: ProjectId, { id: environmentId }: Environment, path: string) {
  return yield* (yield* Folders).add(id, { environmentId, path }, "person");
});
