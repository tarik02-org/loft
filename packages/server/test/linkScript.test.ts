// @module-tag database
import * as Layer from "effect/Layer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, it } from "@effect/vitest";

import type { AddressInfo } from "node:net";
import { overTls, scriptCommand } from "@loft/domain/ownTls";
import { serveHere } from "@loft/utils/testing/serveHere";

import * as NodeCertificates from "../src/adapters/NodeCertificates.ts";
import { createServer } from "../src/adapters/NodeSharedPort.ts";
import { Certificates } from "../src/secrets/Certificates.ts";
import { freePort } from "./support/localServer.ts";
import { programScript } from "../src/environments/linkScript.ts";
import { PROGRAMS } from "../src/environments/ProgramFiles.ts";
import { cookieOf, makeMachine, PASSWORD, setUpAsking } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const files = await forFile(Layer.build(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)));
const { dir, home, ran } = await forFile(
  Effect.provideContext(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectory();
      const [folder, own] = [`${root}/link`, `${root}/home`];
      yield* Effect.forEach([folder, own, `${own}/bin`], (path) => fs.makeDirectory(path));
      // The script asks it who runs it. These tests may be run by root, for whom Loft Link is not.
      yield* fs.writeFileString(`${own}/bin/id`, '#!/bin/sh\necho "$WHO"\n', { mode: 0o755 });
      // In the place of the program is one that notes how it was started.
      for (const name of Object.values(PROGRAMS).flatMap(({ files: all }) => Object.values(all))) {
        yield* fs.writeFileString(`${folder}/${name}`, `#!/bin/sh\necho "$@" > "$HOME/ran"\n`);
      }
      return { dir: folder, home: own, ran: `${own}/ran` };
    }),
    files,
  ),
);
const machine = await forFile(makeMachine);
const server = await forFile(machine.start({ LOFT_LINK_DIR: dir }));
const without = await forFile(makeMachine);
const bare = await forFile(without.start());

const { ask } = await forFile(setUpAsking(server));

/** Runs a script as `curl … | sh` does, as somebody who has nothing of Loft Link yet. */
const run = (script: string, who = "501") =>
  Effect.provideContext(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.remove(ran, { force: true });
      yield* fs.writeFileString(`${home}/script`, script);
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const code = yield* spawner.exitCode(
        ChildProcess.make("sh", ["-c", 'PATH="$HOME/bin:$PATH" sh < "$HOME/script" > /dev/null 2> "$HOME/error"'], {
          env: { HOME: home, WHO: who },
          extendEnv: true,
        }),
      );
      const isRun = yield* fs.exists(ran);
      return { code: Number(code), ran: isRun ? (yield* fs.readFileString(ran)).trim() : undefined };
    }),
    files,
  );
/** As a word looks, but nobody was given it. */
const NOBODYS = "ab".repeat(16);
const script = (word: string, headers = {}) => server.request(`GET /link/${word}`, { headers });

it.live("gets the program and starts it with the word, and spends the word on nobody who only looks", () =>
  Effect.gen(function* () {
    const { word } = yield* ask("computers.invite", { isBrought: false });
    expect(word).toMatch(/^[\da-f]{32}$/);
    const { status, text } = yield* script(word);
    expect(status).toBe(200);
    yield* script(word);
    expect(yield* ask("computers.invitation")).toMatchObject({ _tag: "Waiting" });
    expect(yield* run(text)).toEqual({ code: 0, ran: `link connect http://${server.host} --invitation ${word}` });
  }),
);

it.live("passes on what Loft says if it couldn't get the program itself, and runs nothing", () =>
  Effect.gen(function* () {
    const why = "Your Loft couldn't download loft-cli-linux-x64. Its log says why, and what to do.";
    const origin = yield* serveHere(Effect.succeed(HttpServerResponse.text(why, { status: 503 })));
    const hashes = new Map(Object.values(PROGRAMS.loft.files).map((name) => [name, "ab".repeat(32)]));
    const text = programScript("loft", "shell", { origin, pin: undefined, word: NOBODYS, hashes });
    expect(yield* run(text)).toEqual({ code: 1, ran: undefined });
    expect(yield* (yield* FileSystem.FileSystem).readFileString(`${home}/error`)).toBe(`${why}\n`);
  }).pipe(Effect.scoped, Effect.provideContext(files)),
);

it.live("gets the program for who only signs in, and names no word", () =>
  Effect.gen(function* () {
    expect(yield* run((yield* script("login")).text)).toEqual({ code: 0, ran: `login http://${server.host}` });
    expect((yield* script("windows/login")).text.split("\n")).toEqual(
      expect.arrayContaining(["$Connects = 'login'", `$Loft = 'http://${server.host}'`, "$Word = ''"]),
    );
    expect((yield* script("loft-microsandbox/login")).status).toBe(404);
  }),
);

it.live("has a script for PowerShell, which names the same Loft, the word and the file for Windows", () =>
  Effect.gen(function* () {
    const { status, text } = yield* script(`windows/${NOBODYS}`);
    const file = yield* server.request("GET /link/files/loft-cli-windows-x64.exe");
    expect([status, file.status]).toEqual([200, 200]);
    const hash = yield* Effect.provideContext(
      Effect.flatMap(Digest.Digest, ({ digestHex }) => digestHex(Digest.sha256, new TextEncoder().encode(file.text))),
      files,
    );
    expect(text.split("\n")).toEqual(
      expect.arrayContaining([
        `$Loft = 'http://${server.host}'`,
        `$Word = '${NOBODYS}'`,
        "$File = 'loft-cli-windows-x64.exe'",
        `$Hash = '${hash}'`,
        "$Refused = ''",
      ]),
    );
    expect((yield* script("windows/abcd")).status).toBe(404);
    const refused = (yield* bare.request(`GET /link/windows/${NOBODYS}`)).text;
    expect(refused).toMatch(/^\$Refused = 'This Loft was built without Loft Link/m);
  }),
);

it.live("runs nothing of a script that broke off, wherever that was", () =>
  Effect.gen(function* () {
    const { text } = yield* script(NOBODYS);
    // The last line calls all that is before it. Without its end it is another word, or none.
    const last = text.lastIndexOf("main");
    const cuts = [...text.matchAll(/\n/g)].map(({ index }) => index + 1).filter((at) => at <= last);
    expect(cuts.length).toBeGreaterThan(30);
    for (const at of [...cuts, last + 1, last + 3]) {
      expect([at, (yield* run(text.slice(0, at))).ran]).toEqual([at, undefined]);
    }
  }),
);

it.live("does not start a file that is not the one that was named", () =>
  Effect.gen(function* () {
    const { text } = yield* script(NOBODYS);
    const other = yield* run(text.replaceAll(/\b[0-9a-f]{64}\b/g, "0".repeat(64)));
    expect(other).toEqual({ code: 1, ran: undefined });
  }),
);

it.live("is not for root", () =>
  Effect.gen(function* () {
    const { text } = yield* script(NOBODYS);
    expect(yield* run(text, "0")).toEqual({ code: 1, ran: undefined });
    expect(yield* run(text)).toMatchObject({ code: 0 });
  }),
);

it.live("tells who has no word the same as who has one, and nothing to who asks for something else", () =>
  Effect.gen(function* () {
    const { word } = yield* ask("computers.invite", { isBrought: false });
    const [known, unknown] = [yield* script(word), yield* script(NOBODYS)];
    expect(unknown.text.replaceAll(NOBODYS, word)).toBe(known.text);
    for (const odd of ["abcd", NOBODYS.toUpperCase(), `${NOBODYS.slice(1)}'`, `${NOBODYS}%0Aid`]) {
      expect([odd, (yield* script(odd)).status]).toEqual([odd, 404]);
    }
    expect((yield* server.request("GET /link/files/loft-cli-linux-x64")).status).toBe(200);
    for (const name of ["..%2F..%2Fsecrets.key", "loft", "script"]) {
      expect([name, (yield* server.request(`GET /link/files/${name}`)).status]).toEqual([name, 404]);
    }
  }),
);

it.live("gets the program of a plugin in the same way, by the word that the plugin gave", () =>
  Effect.gen(function* () {
    const { status, text } = yield* script(`loft-microsandbox/${NOBODYS}`);
    expect(status).toBe(200);
    const on = (system: string) => run(text.replace('system="$(uname -s) $(uname -m)"', `system="${system}"`));
    for (const system of ["Linux x86_64", "Darwin arm64"]) {
      const connected = { code: 0, ran: `connect http://${server.host} --invitation ${NOBODYS}` };
      expect(yield* on(system)).toEqual(connected);
    }
    // microsandbox has nothing for a Mac with a processor of Intel.
    expect((yield* on("Darwin x86_64")).code).toBe(1);
    expect((yield* script(`loft-nothing/${NOBODYS}`)).status).toBe(404);
    expect((yield* bare.request(`GET /link/loft-microsandbox/${NOBODYS}`)).text).toContain("without Loft Microsandbox");
  }),
);

it.live("has that program for PowerShell too, and says there what it does and not what another one does", () =>
  Effect.gen(function* () {
    const { status, text } = yield* script(`windows/loft-microsandbox/${NOBODYS}`);
    expect(status).toBe(200);
    expect(text.split("\n")).toEqual(
      expect.arrayContaining([
        "$Connects = 'connect'",
        `$Word = '${NOBODYS}'`,
        "$File = 'loft-microsandbox-windows-x64.exe'",
        "$Refused = ''",
      ]),
    );
    expect(text).not.toContain("administrator");
    expect((yield* script(`windows/${NOBODYS}`)).text).toContain("asks an administrator once");
    expect((yield* script(`windows/loft-nothing/${NOBODYS}`)).status).toBe(404);
    expect((yield* script("windows/loft-microsandbox/login")).status).toBe(404);
    expect((yield* script("windows/loft-microsandbox/abcd")).status).toBe(404);
    const refused = (yield* bare.request(`GET /link/windows/loft-microsandbox/${NOBODYS}`)).text;
    expect(refused).toMatch(/^\$Refused = 'This Loft was built without Loft Microsandbox/m);
  }),
);

it.live("says of no word whether Loft has given it to somebody", () =>
  Effect.gen(function* () {
    const { word } = yield* ask("computers.invite", { isBrought: false });
    for (const path of ["", "windows/", "loft-microsandbox/", "windows/loft-microsandbox/"]) {
      const [given, nobodys] = [yield* script(`${path}${word}`), yield* script(`${path}${NOBODYS}`)];
      expect([path, given.status, given.text]).toEqual([path, 200, nobodys.text.replaceAll(NOBODYS, word)]);
    }
  }),
);

it.live("has no answer for a program that nobody hears", () =>
  Effect.gen(function* () {
    expect((yield* server.request("GET /api/program/loft-nothing")).status).toBe(503);
  }),
);

it.live("is not given out by a Loft that has no Loft Link", () =>
  Effect.gen(function* () {
    const done = yield* bare.request("POST /api/auth/setup", {
      body: { secret: bare.setupSecret(), password: PASSWORD },
    });
    const { text } = yield* bare.request("POST /api/rpc", {
      headers: { cookie: cookieOf(done) },
      body: { tag: "computers.invite", payload: { isBrought: false } },
    });
    expect(JSON.parse(text).exit.cause[0].error).toMatchObject({ _tag: "Rejected" });
    const said = (yield* bare.request(`GET /link/${NOBODYS}`)).text;
    expect(said).toContain("built without Loft Link");
    expect(yield* run(said)).toEqual({ code: 1, ran: undefined });
  }),
);

it.live("runs what the key of this Loft answers, and nothing of somebody in between", () =>
  Effect.gen(function* () {
    const port = yield* freePort;
    // This computer, by an address that others could have too.
    const origin = `http://[::ffff:7f00:1]:${port}`;
    const loft = yield* machine.start({ LOFT_LINK_DIR: dir, LOFT_ORIGIN: origin }, { port });
    const pin = (yield* loft.ownTls.offered) ?? "";
    const path = `/link/loft-microsandbox/${NOBODYS}`;
    // These tests run on other systems too, for which it has no program.
    yield* Effect.provideContext(
      Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.writeFileString(`${home}/bin/uname`, '#!/bin/sh\n[ "$1" = -s ] && echo Linux || echo x86_64\n', {
          mode: 0o755,
        }),
      ),
      files,
    );
    const connects = `connect ${origin} --invitation ${NOBODYS} --pin=${pin}`;
    expect(yield* run(scriptCommand(origin, { path, pin }))).toEqual({ code: 0, ran: connects });

    const link = `/link/${NOBODYS}`;
    expect(yield* run(scriptCommand(origin, { path: link, pin }))).toEqual({ code: 0, ran: `link ${connects}` });
    const forWindows = (yield* loft.request(`GET /link/windows/${NOBODYS}`, {
      headers: { host: new URL(origin).host },
    })).text;
    expect(forWindows.split("\n")).toEqual(
      expect.arrayContaining([`$Loft = '${origin}'`, `$At = '${overTls(origin)}'`, `$Pin = '${pin}'`, "$Anyway = ''"]),
    );

    const between = createServer({ headersTimeout: 60_000 });
    // Effect listens twice too.
    between.server.on("request", () => {});
    between.server.on("request", (_, response) => response.end('echo "of somebody else" > "$HOME/ran"'));
    yield* Effect.callback<void>((resume) => {
      between.server.listen(0, "127.0.0.1", () => {
        resume(Effect.void);
      });
    });
    const { make } = yield* Effect.provide(Certificates, NodeCertificates.layer);
    const { certificate, key } = yield* make;
    between.begin();
    between.answerTls({ certificates: certificate, key, pin: "" });
    // SAFETY: it listens at a port, and not at a path.
    const { port: other } = between.server.address() as AddressInfo;
    const there = `http://127.0.0.1:${other}`;
    // So it answers whoever does not look at the key.
    expect(yield* run(scriptCommand(there, { path, pin: null }))).toMatchObject({ ran: "of somebody else" });
    expect(yield* run(scriptCommand(there, { path, pin }))).toMatchObject({ ran: undefined });
    // Nor is the program from them, if they are there only once the script has come.
    const { text } = yield* loft.request(`GET ${path}`, { headers: { host: new URL(origin).host } });
    expect(yield* run(text.replace(`AT='${overTls(origin)}'`, `AT='${overTls(there)}'`))).toEqual({
      code: 90,
      ran: undefined,
    });
    between.server.close();
    between.server.closeAllConnections();
    yield* Effect.provideContext(
      Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(`${home}/bin/uname`)),
      files,
    );
    yield* loft.stop;
  }),
);

it.live("has Loft Link connect without HTTPS where somebody runs the command all the same", () =>
  Effect.gen(function* () {
    // The address that the script names is of no server: what gets the program in it is sent to this one.
    const plain = yield* machine.start({ LOFT_LINK_DIR: dir, LOFT_ORIGIN: "http://loft.example.com" });
    const at = (path: string) =>
      Effect.map(plain.request(`GET /link/${path}`, { headers: { host: "loft.example.com" } }), ({ text }) => text);
    const gets = (text: string) => text.replace('"$AT/link/files', `"http://${plain.host}/link/files`);
    const connects = `connect http://loft.example.com --invitation ${NOBODYS}`;
    expect(yield* run(gets(yield* at(NOBODYS)))).toEqual({ code: 0, ran: `link ${connects} --without-https` });
    expect(yield* at(`windows/${NOBODYS}`)).toContain("$Anyway = '--without-https'");
    // This one asks for no such word, and would not know it.
    const runtime = (yield* at(`loft-microsandbox/${NOBODYS}`)).replace(
      'system="$(uname -s) $(uname -m)"',
      'system="Linux x86_64"',
    );
    expect(yield* run(gets(runtime))).toEqual({ code: 0, ran: connects });
    yield* plain.stop;
  }),
);
