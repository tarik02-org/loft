// @module-tag database
import { waitFor } from "@loft/domain/testing/waiting";
import { OWN_STORE } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type * as Zone from "@loft/domain/Zone";
import { programHere } from "@loft/domain/testing/programHere";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { environment, leftCall, outcomeIn, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, make, resultOf } from "./support/plain.ts";
import { beating, beatsOn } from "./support/beating.ts";
import { makeLeapingClock } from "@loft/domain/testing/leapingClock";
import { FREE_CREDENTIALS, zoneSays } from "./support/policies.ts";

const SSHD = "/usr/sbin/sshd";
const hasSshd = (await forFile(programHere(SSHD))) !== undefined;

const newKey = Effect.fnUntraced(function* (name: string, zoneIds: ReadonlyArray<Zone.ZoneId>) {
  const input = {
    store: OWN_STORE,
    name,
    description: "",
    zones: onlyIn(...zoneIds),
    value: { _tag: "NewSsh" },
  } as const;
  return yield* (yield* makeKeychain()).create(input);
});

/**
 * This machine again, through an SSH server of the test's own that lets one stored key in. Its home is a folder of the
 * test, as Pi's daemon is installed there.
 */
const overSsh = Effect.fnUntraced(function* (name: string, settings: string) {
  const fs = yield* FileSystem.FileSystem;
  const catalog = yield* Catalog;
  const { id: zoneId } = yield* zone;
  yield* zoneSays(zoneId, ...FREE_CREDENTIALS);
  const local = yield* environment(zoneId);
  const login: CredentialRef = yield* newKey(`${name}-login`, [zoneId]);
  const { cwd } = local;
  // Below those the system gives to outgoing connections.
  const port = 20_000 + Math.floor(Math.random() * 12_000);
  yield* fs.makeDirectory(`${cwd}/home`);
  yield* fs.writeFileString(`${cwd}/authorized`, `${yield* (yield* makeKeychain()).publicKey(login)}\n`);
  yield* fs.writeFileString(
    `${cwd}/sshd_config`,
    [
      `Port ${port}`,
      "ListenAddress 127.0.0.1",
      `HostKey ${cwd}/host`,
      `AuthorizedKeysFile ${cwd}/authorized`,
      `PidFile ${cwd}/pid`,
      `SetEnv HOME=${cwd}/home`,
      "StrictModes no",
      "UsePAM no",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      settings,
    ].join("\n"),
  );
  const { id: helper } = yield* thread([local]);
  // What a command leaves in its session ends with it, and the pid file says that the server has one of its own.
  const listen = say(
    helper,
    call("bash", {
      cwd,
      command: `${SSHD} -f ${cwd}/sshd_config -E ${cwd}/log; while [ ! -s pid ]; do sleep 0.05; done`,
    }),
  );
  /** Gives the machine a key of its own, in place of the one it may have. */
  const makeHostKey = say(
    helper,
    call("bash", { cwd, command: `rm -f host host.pub; ssh-keygen -q -t ed25519 -N "" -f host` }),
  );
  yield* makeHostKey;
  yield* listen;
  const machine = yield* catalog.createEnvironment({
    name: `${name}-machine`,
    target: { _tag: "Ssh", host: "127.0.0.1", port, credential: login },
    zones: onlyIn(zoneId),
  });
  const connections = yield* EnvironmentConnections;
  const trust = Effect.flatMap(connections.scanHostKey(machine), (key) => connections.trustHostKey(machine, key));
  yield* trust.pipe(Effect.retry(Schedule.spaced("200 millis")), waitFor("the host key of the SSH server"));
  return {
    zoneId,
    machine,
    cwd,
    login,
    makeHostKey,
    listen,
    stop: say(helper, call("bash", { cwd, command: "kill $(cat pid); while [ -e pid ]; do sleep 0.05; done" })),
  };
});

// All else of such a machine is in `overSsh.test.ts`.
const leaping = makeLeapingClock();
layer(LoftThatStops({ clock: leaping.clock }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect.skipIf(!hasSshd)("has a file there for each call behind the one that makes it, also in the same step", () =>
    onServer(
      Effect.gen(function* () {
        const { machine, cwd, stop } = yield* overSsh("in-turn", "");
        const { id } = yield* thread([machine]);
        const at = machine.name;
        const [printed, written] = [`${cwd}/printed.txt`, `${cwd}/new/written.txt`];
        const reads = [
          [
            call("bash", { at, command: `sleep 1; echo "high tide at noon" > ${printed}` }),
            call("read", { at, path: printed }),
            call("write", { at, path: written, content: "low tide at six" }),
            call("read", { at, path: written }),
          ].join("\nand "),
          call("bash", { at, command: `echo "spring tide" > ${printed}` }),
          call("read", { at, path: printed }),
        ].join("\nthen ");
        const items = yield* say(id, reads);
        yield* stop;
        const read = items.flatMap(({ content }) =>
          content._tag === "ToolResult" && content.name === "read" ? [content.text.trim()] : [],
        );
        expect(read).toEqual(["high tide at noon", "low tide at six", "spring tide"]);
      }),
    ),
  );

  it.effect.skipIf(!hasSshd)("has an agent go on without a script whose command there does not end", () =>
    onServer(
      Effect.gen(function* () {
        const { machine, cwd, stop } = yield* overSsh("endless", "");
        const { id } = yield* thread([machine]);
        const made = { id, beats: `${cwd}/beats`, go: `${cwd}/go` };
        const position = (yield* settled(id, 0)).at(-1)?.position ?? 0;
        const input = { at: machine.name, command: beating(made) };
        yield* start(
          id,
          call("codemode", { code: `return (await tools.bash(${JSON.stringify(input)})).output.trim();` }),
        );
        yield* beatsOn(made);
        yield* leaping.pass("6 minutes");
        yield* beatsOn(made);
        yield* leaping.pass("5 minutes");
        yield* leftCall(id);
        const told = resultOf(yield* settled(id, position));
        yield* make(made.go);
        const outcome = yield* outcomeIn(id);
        yield* stop;
        expect(told).toMatchObject({ name: "codemode", left: "goesOn", isError: false });
        expect(told?.text).toMatch(/as call-1: it has run for 1[01] minutes/);
        expect(outcome).toMatchObject({ state: "done", text: expect.stringMatching(/tested$/) });
      }),
    ),
  );
});
