import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { serveHere } from "./serveHere.ts";

const ENV = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "a",
  GIT_AUTHOR_EMAIL: "a@example.com",
  GIT_COMMITTER_NAME: "a",
  GIT_COMMITTER_EMAIL: "a@example.com",
};

/** Runs git in a folder, with none of the settings of who runs the tests. */
export const gitIn = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>, input?: Uint8Array) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const process = yield* spawner.spawn(
    ChildProcess.make("git", args, { cwd, env: ENV, extendEnv: true, stdin: Stream.make(input ?? new Uint8Array()) }),
  );
  const [out, code, said] = yield* Effect.all(
    [
      Stream.mkString(Stream.decodeText(process.stdout)),
      process.exitCode,
      Stream.mkString(Stream.decodeText(process.stderr)),
    ],
    { concurrency: "unbounded" },
  );
  return code === 0 ? out.trim() : yield* Effect.die(new Error(`git ${args.join(" ")}: ${said}`));
}, Effect.scoped);

type Content = string | Uint8Array | { readonly link: string } | { readonly program: string } | null;

export interface Repository {
  readonly folder: string;
  /** Runs git there. */
  readonly git: (...args: ReadonlyArray<string>) => Effect.Effect<string>;
  /** Writes files, or removes those that are `null`, and commits. Answers with the commit. */
  readonly commit: (files: Readonly<Record<string, Content>>) => Effect.Effect<string>;
  /** Commits a tree with names that git itself would not take from a folder. */
  readonly commitTree: (entries: ReadonlyArray<TreeEntry>) => Effect.Effect<string>;
  /** Commits ten folders in each of ten folders and so on: a few hundred bytes that name ten billion files. */
  readonly commitBomb: Effect.Effect<string>;
}

interface TreeEntry {
  readonly mode: string;
  readonly name: string;
  /** Of a file its text, of a submodule its commit, and of a folder what is in it. */
  readonly content: string | ReadonlyArray<TreeEntry>;
}

export const makeRepository = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const folder = yield* fs.makeTempDirectoryScoped();
  const run = (args: ReadonlyArray<string>, input?: Uint8Array) =>
    gitIn(folder, args, input).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.orDie,
    );
  yield* run(["init", "--quiet", "--initial-branch=main"]);
  const hash = (type: string, bytes: Uint8Array) =>
    run(["hash-object", "-t", type, "--literally", "-w", "--stdin"], bytes);

  const treeOf = (entries: ReadonlyArray<TreeEntry>): Effect.Effect<string> =>
    Effect.gen(function* () {
      const lines: Array<Uint8Array> = [];
      for (const { mode, name, content } of entries) {
        const id =
          typeof content !== "string"
            ? yield* treeOf(content)
            : mode === "160000"
              ? content
              : yield* hash("blob", new TextEncoder().encode(content));
        lines.push(Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(id, "hex")]));
      }
      return yield* hash("tree", Buffer.concat(lines));
    });

  const commitId = Effect.fnUntraced(function* (tree: string) {
    const commit = yield* run(["commit-tree", "-m", "x", tree]);
    yield* run(["update-ref", "refs/heads/main", commit]);
    return commit;
  });

  const repository: Repository = {
    folder,
    git: (...args) => run(args),
    commit: Effect.fnUntraced(function* (files) {
      yield* Effect.forEach(Object.entries(files), ([path, content]) =>
        Effect.gen(function* () {
          const full = `${folder}/${path}`;
          yield* fs.makeDirectory(full.slice(0, full.lastIndexOf("/")), { recursive: true });
          yield* fs.remove(full, { force: true, recursive: true });
          if (typeof content === "string") {
            yield* fs.writeFileString(full, content);
          } else if (content instanceof Uint8Array) {
            yield* fs.writeFile(full, content);
          } else if (content !== null && "link" in content) {
            yield* fs.symlink(content.link, full);
          } else if (content !== null) {
            yield* fs.writeFileString(full, content.program);
            yield* fs.chmod(full, 0o755);
          }
        }),
      ).pipe(Effect.orDie);
      yield* run(["add", "--all"]);
      yield* run(["commit", "--quiet", "--allow-empty", "--message", "x"]);
      return yield* run(["rev-parse", "HEAD"]);
    }),
    commitTree: (entries) => Effect.flatMap(treeOf(entries), commitId),
    commitBomb: Effect.gen(function* () {
      let tree = yield* treeOf([
        { mode: "100644", name: "SKILL.md", content: "---\nname: bomb\ndescription: Does bomb.\n---\n" },
      ]);
      for (let depth = 0; depth < 10; depth += 1) {
        const entry = (name: number) => [Buffer.from(`40000 ${name}\0`), Buffer.from(tree, "hex")];
        tree = yield* hash("tree", Buffer.concat([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(entry)));
      }
      return yield* commitId(tree);
    }),
  };
  return repository;
});

export interface GitServer {
  readonly url: string;
  /** What each request asked for, with its authorization. */
  readonly seen: Array<{ readonly path: string; readonly authorization: string | undefined }>;
  /** The size of all it answered. */
  readonly sent: () => number;
}

/**
 * Serves the repository as `git` itself does over HTTP. With a password, only to who sends that; another one is answered
 * with the status `wrong`, and with what was sent.
 */
export const serveGit = Effect.fnUntraced(function* (
  { folder }: Pick<Repository, "folder">,
  {
    password,
    wrong = 401,
    before = Effect.void,
    path = "skills",
  }: {
    readonly password?: string;
    readonly wrong?: number;
    /** What each request waits for whose sender is let in. */
    readonly before?: Effect.Effect<void>;
    /** What the repository is called there. */
    readonly path?: string;
  } = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const seen: GitServer["seen"] = [];
  let sent = 0;
  const answer = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { pathname, searchParams } = new URL(request.url, "http://localhost");
    const { headers } = request;
    seen.push({ path: pathname, authorization: headers["authorization"] });
    const given = Buffer.from(headers["authorization"]?.replace("Basic ", "") ?? "", "base64").toString();
    if (password !== undefined && !given.endsWith(`:${password}`)) {
      return HttpServerResponse.text(`You sent ${given}`, {
        status: given === "" ? 401 : wrong,
        headers: { "www-authenticate": 'Basic realm="git"' },
      });
    }
    yield* before;
    const process = yield* spawner.spawn(
      ChildProcess.make("git", ["http-backend"], {
        extendEnv: true,
        env: {
          ...ENV,
          GIT_PROJECT_ROOT: folder,
          GIT_HTTP_EXPORT_ALL: "1",
          PATH_INFO: pathname.replace(`/${path}.git`, "/.git"),
          QUERY_STRING: searchParams.toString(),
          REQUEST_METHOD: request.method,
          CONTENT_TYPE: headers["content-type"] ?? "",
          HTTP_CONTENT_ENCODING: headers["content-encoding"] ?? "",
          GIT_PROTOCOL: headers["git-protocol"] ?? "",
        },
        stdin: Stream.make(request.method === "POST" ? new Uint8Array(yield* request.arrayBuffer) : new Uint8Array()),
      }),
    );
    const all = Buffer.concat([...(yield* Stream.runCollect(process.stdout))]);
    sent += all.length;
    const end = all.indexOf("\r\n\r\n");
    const lines = all.toString("latin1", 0, end).split("\r\n");
    const answered = Object.fromEntries(
      lines.map((line) => line.split(": ")).map(([name = "", value = ""]) => [name.toLowerCase(), value]),
    );
    return HttpServerResponse.uint8Array(all.subarray(end + 4), {
      status: Number(answered["status"]?.slice(0, 3) ?? 200),
      headers: { "content-type": answered["content-type"] ?? "text/plain" },
    });
  }).pipe(Effect.scoped);
  const server: GitServer = { url: `${yield* serveHere(answer)}/${path}.git`, seen, sent: () => sent };
  return server;
});
