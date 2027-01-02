import * as NodeServices from "@effect/platform-node/NodeServices";
import { credentialRefOf, CredentialRef } from "@loft/domain/Credential";
import { NotFound } from "@loft/domain/error";
import { waitFor } from "@loft/domain/testing/waiting";
import { programHere } from "@loft/domain/testing/programHere";
import { serveHere } from "@loft/utils/testing/serveHere";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as ChildProcess from "effect/process/ChildProcess";

import { CredentialPlaces } from "../src/credentials/CredentialPlaces.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { generateKey } from "../src/credentials/sshKeys.ts";
import type { CredentialValue } from "../src/credentials/value.ts";
import { GitRemotes } from "../src/git/GitRemotes.ts";
import type { CommitTree, Remote } from "../src/git/GitRemotes.ts";
import { KnownHostFilesAlone } from "../src/environments/KnownHostFilesLive.ts";
import { GitRemotesLive } from "../src/git/GitRemotesLive.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import { makeRepository, serveGit } from "@loft/utils/testing/gitServer";
import { forFile } from "./support/forFile.ts";

const LARGE = 1024 * 1024;
const SSHD = "/usr/sbin/sshd";
const hasSshd = (await forFile(programHere(SSHD))) !== undefined;

const at = (url: string, more: Partial<Remote> = {}): Remote => ({
  url,
  ref: null,
  credential: null,
  by: "skills",
  ...more,
});

const LOCKED = CredentialRef.make("vault/harbour");

/** Reads repositories with these credentials, in a data folder of its own. */
const makeReading = Effect.fnUntraced(function* (credentials: Readonly<Record<string, CredentialValue>> = {}) {
  const path = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const values = new Map<CredentialRef, CredentialValue>(
    Object.entries(credentials).map(([name, value]) => [credentialRefOf(name), value]),
  );
  const around = Layer.mergeAll(
    Layer.mock(CredentialPlaces, {
      place: () => undefined,
      current: (ref) => {
        if (ref === LOCKED) {
          return Effect.fail(new PlaceClosed({ detail: "The vault is locked", isLocked: true }));
        }
        const value = values.get(ref);
        return value === undefined
          ? Effect.fail(new NotFound({ entity: "Credential", id: ref }))
          : Effect.succeed(value);
      },
    }),
    Layer.mock(CredentialUses, { record: () => Effect.void }),
    Layer.provide(KnownHostFilesAlone, Layer.succeed(DataDirectory, { path })),
  );
  return Context.get(yield* Layer.build(Layer.provide(GitRemotesLive, around)), GitRemotes);
});

/** What is in a file of a tree. */
const textIn = Effect.fnUntraced(function* (tree: CommitTree, path: string) {
  const { id } = yield* Effect.fromNullishOr(tree.entries.find((entry) => entry.path === path));
  yield* tree.measure([id]);
  return new TextDecoder().decode((yield* tree.read([id])).get(id));
});

/** An SSH server on this machine that lets one key in, until the scope closes. */
const serveSsh = Effect.fnUntraced(function* (port: number, publicKey: string) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(`${folder}/authorized`, `${publicKey}\n`);
  const config = [
    `Port ${port}`,
    "ListenAddress 127.0.0.1",
    `HostKey ${folder}/host`,
    `AuthorizedKeysFile ${folder}/authorized`,
    "PidFile none",
    "StrictModes no",
    "UsePAM no",
    "PasswordAuthentication no",
    "KbdInteractiveAuthentication no",
  ];
  yield* fs.writeFileString(`${folder}/config`, config.join("\n"));
  const made = yield* ChildProcess.make("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", `${folder}/host`]);
  yield* made.exitCode;
  const server = yield* ChildProcess.make(SSHD, ["-D", "-e", "-f", `${folder}/config`]);
  yield* Stream.decodeText(server.stderr).pipe(
    Stream.splitLines,
    Stream.filter((line) => line.includes("Server listening")),
    Stream.runHead,
    // It ends without having said so if the port is still taken.
    Effect.flatMap(Effect.fromOption),
    waitFor("the SSH server to listen"),
  );
});

layer(NodeServices.layer, { excludeTestServices: true })("a repository elsewhere", (it) => {
  it.effect("is read at a branch, a tag or its main branch, and no more of it is fetched than is needed", () =>
    Effect.gen(function* () {
      const remotes = yield* makeReading();
      const repository = yield* makeRepository();
      const video = Uint8Array.from({ length: LARGE }, () => Math.floor(Math.random() * 256));
      const first = yield* repository.commit({ "a.md": "first", video });
      yield* repository.git("tag", "-a", "v1", "-m", "x");
      const second = yield* repository.commit({ "a.md": "second" });
      yield* repository.git("branch", "feature/two");
      const third = yield* repository.commit({ "a.md": "third" });
      const read = Effect.fnUntraced(function* (url: string, ref: string | null) {
        const tree = yield* remotes.tree(at(url, { ref }));
        return [tree.commit, yield* textIn(tree, "a.md")];
      });
      const plain = yield* serveGit(repository);
      const seen = [yield* read(plain.url, "v1"), yield* read(plain.url, "feature/two")];
      yield* repository.git("config", "uploadpack.allowFilter", "true");
      const partial = yield* serveGit(repository);
      seen.push(yield* read(partial.url, null));
      const latest = yield* remotes.latest(at(plain.url, { ref: "v1" }));
      const nowhere = yield* Effect.flip(remotes.latest(at(plain.url, { ref: "nope" })));
      yield* repository.git("update-ref", "-d", "refs/heads/main");
      const empty = yield* Effect.flip(remotes.tree(at(plain.url)));
      expect(seen).toEqual([
        [first, "first"],
        [second, "second"],
        [third, "third"],
      ]);
      expect(latest).toBe(first);
      expect(plain.sent()).toBeGreaterThan(LARGE);
      expect(partial.sent()).toBeLessThan(LARGE);
      expect(nowhere.message).toContain("no branch or tag called nope");
      expect(empty.message).toContain("empty");
    }),
  );

  it.effect("runs and unpacks nothing here, and is told as it is written, whatever that is", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const remotes = yield* makeReading();
      const mark = `${yield* fs.makeTempDirectoryScoped()}/ran`;
      const repository = yield* makeRepository();
      yield* repository.commit({
        "notes.md": "one\ntwo\n",
        "run.sh": { program: "echo" },
        passwd: { link: "/etc/passwd" },
        ".gitattributes": "* filter=evil diff=evil text eol=crlf\n",
        ".gitconfig": `[filter "evil"]\n smudge = sh -c 'touch ${mark}; cat'\n`,
        ".git-hooks/post-checkout": { program: `#!/bin/sh\ntouch ${mark}\n` },
        ".lfsconfig": "x",
      });
      const tree = yield* remotes.tree(at((yield* serveGit(repository)).url));
      const texts = [yield* textIn(tree, "notes.md"), yield* textIn(tree, "passwd")];
      const crafted = yield* makeRepository();
      yield* crafted.commitTree([
        { mode: "100644", name: "../../etc/cron", content: "x" },
        { mode: "160000", name: "vendor", content: "1".repeat(40) },
      ]);
      const odd = yield* remotes.tree(at((yield* serveGit(crafted)).url));
      const kindOf = (path: string) => {
        const { kind, isExecutable } = tree.entries.find((entry) => entry.path === path) ?? {};
        return [kind, isExecutable];
      };
      expect(texts).toEqual(["one\ntwo\n", "/etc/passwd"]);
      expect([kindOf("notes.md"), kindOf("run.sh"), kindOf("passwd")]).toEqual([
        ["file", false],
        ["file", true],
        ["link", false],
      ]);
      expect(odd.entries.map(({ path, kind }) => [path, kind])).toEqual([
        ["../../etc/cron", "file"],
        ["vendor", "submodule"],
      ]);
      expect(yield* fs.exists(mark)).toBe(false);
    }),
  );

  it.effect("is given up if it never ends", () =>
    Effect.gen(function* () {
      const remotes = yield* makeReading();
      const bomb = yield* makeRepository();
      yield* bomb.commitBomb;
      const endless = yield* Effect.flip(remotes.tree(at((yield* serveGit(bomb)).url)));
      expect(endless.message).toContain("too many files");
    }),
  );

  it.effect("is read with a credential if it is private, which nothing ever shows", () =>
    Effect.gen(function* () {
      const password = "s3cret-of-the-repository";
      const logged: Array<string> = [];
      const Logged = Logger.layer([Logger.make(({ message, cause }) => logged.push(String(message), String(cause)))]);
      const right = { credential: credentialRefOf("right") };
      const seen = yield* Effect.gen(function* () {
        const remotes = yield* makeReading({
          right: { _tag: "Secret", value: Redacted.make(password) },
          ssh: generateKey("ssh"),
        });
        const repository = yield* makeRepository();
        yield* repository.commit({ "a.md": "in the vault" });
        const server = yield* serveGit(repository, { password });
        const answering = (wrong: number) => serveGit(repository, { password: "another one", wrong });
        const refusal = (remote: Remote) =>
          Effect.map(
            Effect.flip(remotes.tree(remote)),
            (error) => `${error.message} ${error._tag === "RepositoryFailed" ? error.detail : ""}`,
          );
        // An address that leads to another host, which asks for a password too.
        const target = yield* serveGit(repository, { password });
        const leading = yield* serveHere(
          Effect.map(HttpServerRequest.HttpServerRequest, ({ url }) =>
            HttpServerResponse.redirect(`${target.url}${url.replace("/skills.git", "")}`),
          ),
        );
        return {
          text: yield* textIn(yield* remotes.tree(at(server.url, right)), "a.md"),
          without: yield* refusal(at(server.url)),
          refused: yield* refusal(at((yield* answering(401)).url, right)),
          forbidden: yield* refusal(at((yield* answering(403)).url, right)),
          repeated: yield* refusal(at((yield* answering(500)).url, right)),
          wrongKind: yield* refusal(at(server.url, { credential: credentialRefOf("ssh") })),
          gone: yield* refusal(at(server.url, { credential: credentialRefOf("gone") })),
          locked: yield* refusal(at(server.url, { credential: LOCKED })),
          led: yield* refusal(at(`${leading}/skills.git`, right)),
          sent: target.seen.map(({ authorization }) => authorization),
        };
      }).pipe(Effect.provide(Logged));
      expect(seen.text).toBe("in the vault");
      expect(seen.without).toContain("Choose a credential");
      expect(seen.refused).toContain("doesn't accept this credential");
      expect(seen.forbidden).toContain("doesn't accept this credential");
      expect(seen.wrongKind).toContain("is an SSH key");
      expect(seen.gone).toContain("can't be read");
      expect(seen.locked).toContain("is locked");
      // The server said what it was sent, and `git` repeats it.
      expect(seen.repeated).toContain("You sent oauth2:***");
      expect(seen.sent.length).toBeGreaterThan(0);
      expect(seen.sent.filter((authorization) => authorization !== undefined)).toEqual([]);
      const shown = [JSON.stringify(seen), ...logged].join("\n");
      for (const form of [password, btoa(`oauth2:${password}`)]) {
        expect(shown).not.toContain(form);
      }
    }),
  );

  it.effect.skipIf(!hasSshd)("is read over SSH with a stored key, from the host it knows", () =>
    Effect.gen(function* () {
      // Below those the system gives to outgoing connections.
      const port = 20_000 + Math.floor(Math.random() * 12_000);
      const key = generateKey("right");
      const remotes = yield* makeReading({ right: key, wrong: generateKey("wrong") });
      const repository = yield* makeRepository();
      const commit = yield* repository.commit({ "a.md": "far away" });
      const url = `ssh://127.0.0.1:${port}${repository.folder}`;
      const latest = (name: string | null) =>
        remotes.latest(at(url, { credential: name === null ? null : credentialRefOf(name) }));
      const refusal = (name: string | null) => Effect.map(Effect.flip(latest(name)), (error) => JSON.stringify(error));
      const first = yield* Effect.scoped(
        Effect.andThen(
          serveSsh(port, key.publicKey),
          Effect.all({ right: latest("right"), wrong: refusal("wrong"), none: refusal(null) }),
        ),
      );
      // Another host at the same address, which the key would open too.
      const other = yield* Effect.scoped(
        Effect.andThen(
          serveSsh(port, key.publicKey).pipe(
            Effect.retry(Schedule.spaced("200 millis")),
            waitFor("another SSH server at the same port"),
          ),
          refusal("right"),
        ),
      );
      expect(first.right).toBe(commit);
      expect(first.wrong).toContain("Permission denied");
      expect(first.none).toContain("Permission denied");
      expect(other).toContain("HostKeyChanged");
    }),
  );
});
