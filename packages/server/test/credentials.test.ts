// @module-tag database
import type { Line } from "@loft/domain/Permission";
import { waitUntil } from "@loft/domain/testing/waiting";
import { OWN_STORE } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { NewValue } from "@loft/domain/Keychain";
import { HOME } from "@loft/domain/WorkspaceFile";
import type * as Zone from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach, beforeEach, expect, vi, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { Requests } from "../src/access/Requests.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, linesIn, resultOf, untilMade } from "./support/plain.ts";
import { tablesWith } from "./support/tablesWith.ts";
import { FREE_CREDENTIALS, ofCredential, zoneSays } from "./support/policies.ts";

/** A zone whose threads may do with credentials what the rules say. */
const zoneWith = Effect.fnUntraced(function* (lines: ReadonlyArray<Line>) {
  const { id } = yield* zone;
  yield* zoneSays(id, ...lines);
  return { id };
});

let made = 0;
const credential = Effect.fnUntraced(function* (zoneIds: ReadonlyArray<Zone.ZoneId>, value: NewValue) {
  const number = (made += 1);
  return yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: `credential-${number}`,
    description: `number ${number}`,
    zones: onlyIn(...zoneIds),
    value,
  });
});
const secret = (value: string): NewValue => ({ _tag: "Secret", value });
const readText = (path: string) => Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path));

/** Signs a file with the key whose public half is in `key.pub`, and checks what came out. */
const sign = (name: string) =>
  `echo text > ${name}; ssh-keygen -q -Y sign -n file -f key.pub ${name} && ssh-keygen -Y check-novalidate -n file -s ${name}.sig < ${name}`;

const logged: string[] = [];
beforeEach(() => {
  logged.length = 0;
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: ReadonlyArray<unknown>) => {
      logged.push(parts.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("gives a command a value that nothing else gets to see", () =>
    onServer(
      Effect.gen(function* () {
        const value = "ghp_9f/Zx+81kQwErTy";
        const { id: zoneId } = yield* zoneWith(FREE_CREDENTIALS);
        const env = yield* environment(zoneId);
        const ref = yield* credential([zoneId], secret(value));
        const created = yield* thread([env]);
        const command = [
          `printf %s "$TOKEN" > token`,
          `ps -axww -o args= > processes`,
          // Whole, in two pieces that come one after the other, and as `curl -u` would send it.
          `echo "it is $TOKEN"`,
          `printf %s "\${TOKEN:0:9}"; sleep 0.4; echo "\${TOKEN:9}"`,
          `printf %s "me:$TOKEN" | base64`,
          `echo "why $TOKEN" >&2`,
        ].join("\n");
        const items = yield* say(created.id, call("bash", { command, cwd: env.cwd, credentials: { TOKEN: ref } }));
        const uses = yield* (yield* CredentialUses).all;
        const id = created.id;
        const at = env.name;
        const result = resultOf(items);
        const given = yield* readText(`${env.cwd}/token`);
        const processes = (yield* readText(`${env.cwd}/processes`)).split("\n");
        const tables = yield* tablesWith(value);
        const used = uses.get(ref);
        expect(given).toBe(value);
        const stars = "*".repeat(value.length);
        expect(result).toMatchObject({ isError: false });
        expect(result?.text.split("\n").slice(0, 2)).toEqual([`it is ${stars}`, stars]);
        expect(result?.text.split("\n").at(-1)).toBe(`why ${stars}`);
        expect(result?.text).not.toContain(btoa(`me:${value}`).slice(6, 24));
        expect(processes.some((line) => line.includes("ps -axww"))).toBe(true);
        // Only those that show it: the others are nobody's business in a report.
        expect(processes.filter((line) => line.includes(value))).toEqual([]);
        expect(tables).toEqual([]);
        expect(logged.join("\n")).not.toContain(value);
        expect(used).toMatchObject([{ by: "command", at, threadId: id, count: 1 }]);
      }),
    ),
  );

  it.effect("masks what a command prints after a restart, also a value that was half out", () =>
    Effect.gen(function* () {
      const value = "restart-secret-0123456789";
      const { id, cwd } = yield* onServer(
        Effect.gen(function* () {
          const { id: zoneId } = yield* zoneWith(FREE_CREDENTIALS);
          const env = yield* environment(zoneId);
          const ref = yield* credential([zoneId], secret(value));
          const created = yield* thread([env]);
          const command = [
            `printf 'begin %s' "\${TOKEN:0:12}"; echo >> log`,
            untilMade("go"),
            `echo "\${TOKEN:12} end"; echo "again $TOKEN"; echo >> log`,
          ].join("\n");
          yield* start(created.id, call("bash", { command, cwd: env.cwd, credentials: { TOKEN: ref } }));
          const terminals = yield* Terminals;
          yield* Effect.flatMap(
            terminals.commands(created),
            Effect.forEach((terminal) => terminals.text(terminal.id)),
          ).pipe(waitUntil("what the command printed to be stored", (stored) => stored.join("").includes("begin")));
          // What it was given is its own: neither a change nor a removal of the credential shows it.
          yield* (yield* makeKeychain()).remove(ref);
          return { id: created.id, cwd: env.cwd };
        }),
      );
      yield* restart();
      const { result, lines, tables, sealed } = yield* onServer(
        Effect.gen(function* () {
          yield* (yield* FileSystem.FileSystem).writeFileString(`${cwd}/go`, "");
          const items = yield* settled(id, 0);
          const last = resultOf(items) ?? resultOf(yield* settled(id, items.at(-1)?.position ?? 0));
          const sql = yield* SqlClient.SqlClient;
          return {
            result: last,
            lines: yield* linesIn(`${cwd}/log`, 2),
            tables: [...(yield* tablesWith(value)), ...(yield* tablesWith(value.slice(0, 12)))],
            sealed: yield* sql`SELECT 1 FROM terminals WHERE sealed IS NOT NULL`,
          };
        }),
      );
      const stars = "*".repeat(value.length);
      expect(result).toMatchObject({ isError: false, text: `begin ${stars} end\nagain ${stars}` });
      expect(lines).toBe(2);
      expect(tables).toEqual([]);
      expect(sealed).toEqual([]);
    }),
  );

  it.effect("gives a script in the workspace a value too, and masks what it prints", () =>
    onServer(
      Effect.gen(function* () {
        const value = "project secret/77";
        const { id: zoneId } = yield* zoneWith(FREE_CREDENTIALS);
        const login = yield* credential([zoneId], { _tag: "Login", username: "mira", password: value });
        const ssh = yield* credential([zoneId], { _tag: "NewSsh" });
        const { id, projectId } = yield* thread([], null, zoneId);
        yield* (yield* Projects).equip(projectId, { attach: [(yield* environment(zoneId)).id] });
        const inProject = (command: string, ref: CredentialRef) =>
          say(id, call("bash", { at: "workspace", command, credentials: { DB: ref } }));
        const items = yield* inProject(
          `printf %s "$DB" > db; echo "$DB_USERNAME:$DB"; printf %s "$DB" | base64`,
          login,
        );
        const result = resultOf(items);
        const file = yield* (yield* WorkspaceFiles).read(projectId, `${HOME}/db`);
        const tables = yield* tablesWith(value);
        const key = resultOf(yield* inProject("true", ssh));
        expect(new TextDecoder().decode(file)).toBe(value);
        expect(result?.text.split("\n")[0]).toBe(`mira:${"*".repeat(value.length)}`);
        expect(result?.text).not.toContain(btoa(value).slice(0, 8));
        expect(tables).toEqual([]);
        expect(key).toMatchObject({ isError: true });
      }),
    ),
  );

  it.effect("asks before each use what policies leave open, and tells using from revealing", () =>
    onServer(
      Effect.gen(function* () {
        const value = "only-by-the-rules";
        const requests = yield* Requests;
        const attempt = Effect.fnUntraced(function* (lines: ReadonlyArray<Line>, approves: boolean) {
          const { id: zoneId } = yield* zoneWith(lines);
          const env = yield* environment(zoneId);
          const ref = yield* credential([zoneId], secret(value));
          const { id } = yield* thread([env]);
          const asked: string[] = [];
          const person = Effect.gen(function* () {
            for (const request of (yield* requests.ofThread(id)).filter(({ answer }) => answer === null)) {
              asked.push(request.ask._tag === "Approval" ? request.ask.action.kind : request.ask._tag);
              yield* requests.answer(
                request.id,
                approves ? { _tag: "Approved" } : { _tag: "Declined", note: "Not that one" },
              );
            }
          });
          return yield* Effect.gen(function* () {
            const used = resultOf(
              yield* say(id, call("bash", { command: "touch ran", cwd: env.cwd, credentials: { TOKEN: ref } })),
            );
            const ran = yield* (yield* FileSystem.FileSystem).exists(`${env.cwd}/ran`);
            const shown = resultOf(yield* say(id, call("reveal_credential", { name: ref, reason: "to see it" })));
            return { used, ran, shown, asked };
          }).pipe(Effect.raceFirst(Effect.andThen(Effect.repeat(person, Schedule.spaced("20 millis")), Effect.never)));
        });
        const seen = yield* Effect.all(
          {
            approved: attempt([], true),
            declined: attempt([], false),
            denied: attempt([ofCredential("loft/*", "never")], true),
            usable: attempt([ofCredential("loft/*", "allow")], false),
            open: attempt(FREE_CREDENTIALS, false),
          },
          { concurrency: "unbounded" },
        );
        const both = ["credential.use", "credential.reveal"];
        expect(seen.approved).toMatchObject({
          used: { isError: false },
          ran: true,
          shown: { text: value },
          asked: both,
        });
        expect(seen.declined).toMatchObject({
          used: { isError: true },
          ran: false,
          shown: { isError: true },
          asked: both,
        });
        expect(seen.declined.used?.text).toContain("Not that one");
        expect(seen.denied).toMatchObject({ used: { isError: true }, ran: false, shown: { isError: true }, asked: [] });
        expect(seen.usable).toMatchObject({ used: { isError: false }, ran: true, shown: { isError: true } });
        expect(seen.usable.asked).toEqual(["credential.reveal"]);
        expect(seen.usable.shown?.text).not.toContain(value);
        expect(seen.open).toMatchObject({ shown: { isError: false, text: value }, asked: [] });
      }),
    ),
  );

  it.effect("lets a command sign with an SSH key that stays on the server, also after a restart", () =>
    Effect.gen(function* () {
      const { id, cwd, publicKey } = yield* onServer(
        Effect.gen(function* () {
          const { id: zoneId } = yield* zoneWith(FREE_CREDENTIALS);
          const env = yield* environment(zoneId);
          const ref = yield* credential([zoneId], { _tag: "NewSsh" });
          const { id: threadId } = yield* thread([env]);
          const command = [
            `echo "$KEY" > key.pub; echo "$SSH_AUTH_SOCK" > socket; env > environment`,
            `ssh-add -L`,
            sign("one"),
            `ssh-add -D; echo >> log`,
            untilMade("go"),
            // The agent is there again some moments after the restart.
            `until ssh-add -l > /dev/null 2>&1; do sleep 0.1; done`,
            sign("two"),
          ].join("\n");
          yield* start(threadId, call("bash", { command, cwd: env.cwd, credentials: { KEY: ref } }));
          yield* linesIn(`${env.cwd}/log`, 1);
          return { id: threadId, cwd: env.cwd, publicKey: yield* (yield* makeKeychain()).publicKey(ref) };
        }),
      );
      yield* restart();
      const { result, given, socket } = yield* onServer(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = (yield* fs.readFileString(`${cwd}/socket`)).trim();
          yield* fs.writeFileString(`${cwd}/go`, "");
          const items = yield* settled(id, 0);
          const last = resultOf(items) ?? resultOf(yield* settled(id, items.at(-1)?.position ?? 0));
          return {
            result: last,
            given: yield* fs.readFileString(`${cwd}/environment`),
            socket: yield* fs.exists(path).pipe(waitUntil("the socket of the agent to go", (there) => !there)),
          };
        }),
      );
      expect(publicKey).toMatch(/^ssh-ed25519 \S+ loft\/credential-\d+$/);
      expect(result).toMatchObject({ isError: false });
      expect(result?.text).toContain(publicKey);
      expect(result?.text.match(/Good "file" signature/g)).toHaveLength(2);
      expect(given).toContain(publicKey);
      expect(given).not.toContain("PRIVATE KEY");
      // The agent is gone with the command.
      expect(socket).toBe(false);
    }),
  );

  it.effect("takes the agent away from a command that was stopped", () =>
    onServer(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { id: zoneId } = yield* zoneWith(FREE_CREDENTIALS);
        const env = yield* environment(zoneId);
        const ref = yield* credential([zoneId], { _tag: "NewSsh" });
        const { id } = yield* thread([env]);
        const command = `echo "$SSH_AUTH_SOCK" > socket; sleep 60`;
        yield* start(id, call("bash", { command, cwd: env.cwd, credentials: { KEY: ref } }));
        yield* linesIn(`${env.cwd}/socket`, 1);
        const path = (yield* fs.readFileString(`${env.cwd}/socket`)).trim();
        const before = yield* fs.exists(path);
        yield* (yield* AgentRunner).stop(id);
        const left = {
          before,
          after: yield* fs.exists(path).pipe(waitUntil("the socket of the agent to go", (there) => !there)),
        };
        expect(left).toEqual({ before: true, after: false });
      }),
    ),
  );
});
