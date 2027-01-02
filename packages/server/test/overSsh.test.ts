import { CallId } from "@loft/domain/CallId";
import { FolderId } from "@loft/domain/ProjectFolder";
import type { FilePlace } from "@loft/domain/FilePlace";
import { markOfText } from "@loft/domain/FilePlace";
import { clockWith } from "@loft/domain/testing/clockWith";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import { programHere } from "@loft/domain/testing/programHere";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { givenOf, NOTHING_GIVEN } from "../src/credentials/given.ts";
import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { EnvironmentPorts } from "../src/environments/EnvironmentPorts.ts";
import { TurnedOff } from "../src/equipment/TurnedOff.ts";
import { makePlaceFiles } from "../src/files/PlaceFilesLive.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Repositories } from "../src/repositories/Repositories.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { forFile } from "./support/forFile.ts";
import { hastened } from "./support/hastened.ts";
import { keychainHere } from "./support/kits/machinesHere.ts";
import { newGpgKeyHere, newKeyHere, overSsh, SSHD, storedHere } from "./support/kits/sshHere.ts";
import {
  agentHere,
  inTerminals,
  keptHere,
  localHere,
  TerminalsHere,
  TerminalsPlace,
} from "./support/kits/terminalsHere.ts";
import { linesIn, make, programEnd, untilMade } from "./support/plain.ts";
import { echoes, throughPort } from "./support/ports.ts";

// What an agent makes of a machine that it reaches so is in `sshMachine.test.ts`.

const found = await forFile(
  Effect.all({ sshd: programHere(SSHD), sops: programHere("sops"), gpg: programHere("gpg") }),
);
const [hasSshd, hasSops, hasGpg] = [found.sshd !== undefined, found.sops !== undefined, found.gpg !== undefined];
const SOPS = found.sops ?? "sops";
// Whether a machine answers again is looked at every five seconds.
const soon = Effect.provideService(Clock.Clock, hastened("5 seconds"));

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("a machine over SSH", (it) => {
  it.effect.skipIf(!hasSshd)("tells a key that it does not know from one that has changed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const connections = yield* EnvironmentConnections;
      const { machine, makeHostKey, listen, stop, login } = yield* overSsh();
      const { run } = yield* agentHere();
      expect(yield* run(machine, "echo here")).toMatchObject({ isError: false, text: "here" });
      expect((yield* keychainHere).uses).toContainEqual({ ref: login, by: "environment", at: machine.name });
      // Each start of a connection looks at the key.
      const refusal = Effect.andThen(connections.forget(machine.id), Effect.flip(connections.status(machine)));
      yield* stop;
      yield* makeHostKey;
      yield* listen;
      expect(yield* refusal).toMatchObject({
        reason: { _tag: "ChangedHostKey" },
        detail: "The host key of 127.0.0.1 changed; remove the old key to continue",
      });
      yield* fs.remove(`${(yield* DataDirectory).path}/known_hosts`);
      expect(yield* refusal).toMatchObject({
        reason: { _tag: "UnknownHostKey" },
        detail: "The host key of 127.0.0.1 is not trusted yet",
      });
      // The person is asked about it where an agent met it.
      expect(yield* run(machine, "true")).toMatchObject({ isError: true, untrusted: machine.name });
    }),
  );

  it.effect.skipIf(!hasSshd)("still masks a command that was stopped while its machine could not be reached", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const connections = yield* EnvironmentConnections;
      const { machine, cwd, listen, stop } = yield* overSsh();
      const { thread, run } = yield* agentHere();
      const secret = Redacted.make("out-of-reach-value");
      const given = { ...NOTHING_GIVEN, env: { TOKEN: secret }, hidden: [secret] };
      const command = `echo >> progress; ${untilMade("go")}; echo "late $TOKEN"`;
      const running = yield* Effect.forkChild(run(machine, command, { cwd, given }));
      yield* linesIn(`${cwd}/progress`, 1);
      const terminal = Effect.flatMap(terminals.commands(thread), ([one]) => Effect.fromNullishOr(one));
      const { id } = yield* terminal;
      // It may run before Loft has heard that it does. One that is lost by then is not followed.
      yield* terminals.hidesInput(id);
      yield* stop;
      yield* connections.forget(machine.id);
      yield* Fiber.interrupt(running);
      yield* listen;
      yield* make(`${cwd}/go`);
      expect(yield* terminal).toMatchObject({ state: "exited" });
      const text = yield* terminals.text(id).pipe(waitUntil("the late line", (all) => all.includes("late")));
      expect(text.trim()).toBe(`late ${"*".repeat(18)}`);
    }).pipe(soon),
  );

  it.effect.skipIf(!hasSshd)("leaves a command that it could not reach to nobody who would not mask it", () =>
    Effect.gen(function* () {
      const { rows } = yield* keptHere;
      const { machine, stop } = yield* overSsh();
      const { thread, run } = yield* agentHere();
      const secret = Redacted.make("never-reached-value");
      yield* stop;
      /** How it is as it is let go: another server takes up at once what runs then. */
      const free: Array<string | undefined> = [];
      const letGo = rows.followers.delete.bind(rows.followers);
      rows.followers.delete = (id) => {
        const terminal = rows.terminals.get(id);
        if (terminal?.threadId === thread.id) {
          free.push(terminal.state);
        }
        return letGo(id);
      };
      const given = { ...NOTHING_GIVEN, env: { TOKEN: secret }, hidden: [secret] };
      expect(yield* run(machine, "echo $TOKEN", { given })).toMatchObject({ isError: true });
      rows.followers.delete = letGo;
      expect(new Set(free)).toEqual(new Set(["lost"]));
      const terminal = [...rows.terminals.values()].find(({ threadId }) => threadId === thread.id);
      expect(terminal).toMatchObject({ state: "lost", sealed: null });
    }),
  );

  it.effect.skipIf(!hasSshd)("does not start a command where it refuses to forward the agent", () =>
    Effect.gen(function* () {
      const { machine, cwd } = yield* overSsh("AllowStreamLocalForwarding no");
      const { run } = yield* agentHere();
      const given = givenOf([{ name: "KEY", ...(yield* newKeyHere("unused")) }]);
      const result = yield* run(machine, "touch ran", { cwd, given });
      expect(result.isError).toBe(true);
      expect(result.text).toContain("did not forward the socket");
      expect(yield* (yield* FileSystem.FileSystem).exists(`${cwd}/ran`)).toBe(false);
    }),
  );

  it.effect.skipIf(!hasSshd)("reaches what programs listen on, as here, and says if none does or it lets nobody", () =>
    Effect.gen(function* () {
      const [{ machine }, closed, here] = [yield* overSsh(), yield* overSsh("AllowTcpForwarding no"), yield* localHere];
      const port = yield* echoes;
      for (const at of [here, machine]) {
        expect([yield* throughPort(at, port, 10), yield* throughPort(at, port, 3_000_000)]).toEqual([true, true]);
        // Nobody may listen there without being root.
        expect(yield* Effect.flip(throughPort(at, 1, 1))).toMatchObject({ _tag: "PortClosed", port: 1 });
        // From here all other hosts are as far away.
        expect(yield* throughPort(at, port, 3_000_000, "127.0.0.1")).toBe(true);
        for (const [host, away] of [
          ["127.0.0.1", 1],
          ["nowhere.invalid", 443],
        ] as const) {
          expect(yield* Effect.flip(throughPort(at, away, 1, host))).toMatchObject({
            _tag: "HostClosed",
            detail: `${host}:${away} does not answer`,
          });
        }
      }
      const many = yield* Effect.forEach(Array.from({ length: 20 }), () => throughPort(machine, port, 50_000), {
        concurrency: "unbounded",
      });
      expect(many.every(Boolean)).toBe(true);
      expect(yield* Effect.flip(throughPort(closed.machine, port, 1))).toMatchObject({
        _tag: "EnvironmentUnavailable",
        detail: "its SSH server lets nobody reach ports (AllowTcpForwarding)",
      });
    }),
  );

  it.effect.skipIf(!hasSshd)("lets nothing reach it while it is turned off, and finds what went on there", () =>
    Effect.gen(function* () {
      const { set } = yield* TurnedOff;
      const connections = yield* EnvironmentConnections;
      const { machine, cwd } = yield* overSsh();
      const { projectId, run } = yield* agentHere();
      const terminals = yield* Terminals;
      const shell = yield* terminals.open(projectId, machine);
      const row = { page: ENVIRONMENTS, row: machine.id };
      const command = `echo early; echo >> progress; ${untilMade("go")}; echo late; echo >> progress`;
      const running = yield* Effect.forkChild(run(machine, command, { cwd }));
      yield* linesIn(`${cwd}/progress`, 1);
      const port = yield* echoes;
      const { output } = yield* (yield* EnvironmentPorts).connect(machine, port);
      const listening = yield* Effect.forkChild(Effect.exit(Stream.runDrain(output)));

      yield* set(row, true);
      // What was open ends.
      yield* Fiber.join(listening);
      const refused = {
        _tag: "EnvironmentUnavailable",
        reason: { _tag: "TurnedOff" },
        detail: "it is turned off in Settings",
      };
      // Also for who read the environment before that, as all here do.
      expect(yield* Effect.flip(connections.status(machine))).toMatchObject(refused);
      expect(yield* Effect.flip(connections.scanHostKey(machine))).toMatchObject(refused);
      expect(yield* Effect.flip(throughPort(machine, port, 10))).toMatchObject(refused);
      expect(yield* connections.isOpen(machine)).toBe(false);
      // It goes on there, so nobody is to take it for one that can be ended.
      expect(yield* Effect.flip(terminals.isAtWork(shell.id))).toMatchObject(refused);
      expect(yield* run(machine, "true", { cwd })).toMatchObject({
        isError: true,
        text: expect.stringContaining("it is turned off in Settings"),
      });

      yield* make(`${cwd}/go`);
      yield* linesIn(`${cwd}/progress`, 2);
      yield* set(row, false);
      expect(yield* Fiber.join(running)).toMatchObject({ isError: false, text: expect.stringMatching(/early\s+late/) });
      expect(yield* throughPort(machine, port, 10)).toBe(true);
    }).pipe(Effect.scoped, soon),
  );

  it.effect.skipIf(!hasSshd)("has files written in place as a person made them, and not over what has changed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { machine, cwd } = yield* overSsh();
      const { projectId } = yield* agentHere();
      const root = `${cwd}/site`;
      yield* fs.makeDirectory(root);
      yield* fs.writeFileString(`${root}/run.sh`, "\uFEFFone\r\ntwo");
      yield* fs.chmod(`${root}/run.sh`, 0o750);
      yield* fs.symlink(`${root}/run.sh`, `${root}/link.sh`);
      const id = FolderId.make("site");
      const folder = { id, environmentId: machine.id, path: root, isRepository: false, remote: null, isMain: true };
      const { save, stat } = yield* makePlaceFiles().pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(Folders, { list: () => Effect.succeed([folder]) }),
            Layer.mock(Repositories, {}),
            Layer.mock(WorkspaceFiles, {}),
          ),
        ),
      );
      const place: FilePlace = { _tag: "Repository", repositoryId: id };
      const before = markOfText("one\r\ntwo");
      yield* save(projectId, place, "link.sh", { before, text: "one\r\n2" });
      expect([...(yield* fs.readFile(`${root}/run.sh`))]).toEqual([...new TextEncoder().encode("\uFEFFone\r\n2")]);
      expect((yield* fs.stat(`${root}/run.sh`)).mode & 0o777).toBe(0o750);
      expect(yield* fs.readLink(`${root}/link.sh`)).toBe(`${root}/run.sh`);
      // Somebody else is at it there.
      yield* fs.writeFileString(`${root}/run.sh`, "theirs\n");
      expect(yield* Effect.flip(save(projectId, place, "run.sh", { before, text: "mine" }))).toMatchObject({
        _tag: "FileMovedOn",
      });
      expect(yield* fs.readFileString(`${root}/run.sh`)).toBe("theirs\n");
      yield* save(projectId, place, "new/note.txt", { before: null, text: "new" });
      expect(yield* stat(projectId, place, "new/note.txt")).toMatchObject({ kind: "file", size: 3 });
    }),
  );
});

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("keys that stay here", (it) => {
  it.effect.skipIf(!hasSshd)("sign commits on a machine, beside the key that a command has there", () =>
    Effect.gen(function* () {
      const { machine, cwd } = yield* overSsh();
      const { run } = yield* agentHere();
      const [signer, pusher] = [yield* newKeyHere("signs"), yield* newKeyHere("pushes")];
      const email = "mira@harbour.example";
      const { privateKey: key, publicKey } = signer.value;
      const given = {
        ...givenOf([{ name: "KEY", ...pusher }]),
        commits: {
          config: { "user.name": "Mira Lind", "user.email": email },
          signer: { ref: signer.ref, key, publicKey, isAsked: false },
          folder: null,
        },
      };
      const command = [
        `mkdir repo && cd repo && git init -q . && echo one > one && git add one && git commit -qm one`,
        `echo '${email} ${publicKey}' > ../allowed`,
        `git -c gpg.ssh.allowedSignersFile="$PWD/../allowed" log -1 --format='%G? %an'`,
        `ssh-add -L`,
      ].join("\n");
      const { text } = yield* run(machine, command, { cwd, given });
      expect(text.trim().split("\n")).toEqual(["G Mira Lind", pusher.value.publicKey]);
    }),
  );

  it.effect.skipIf(!hasSshd || !hasSops)("open a file of sops there, once somebody lets them", () =>
    Effect.gen(function* () {
      const { asked, decide } = yield* keptHere;
      const { machine, cwd } = yield* overSsh();
      const { run } = yield* agentHere();
      const age = yield* storedHere("opens", { _tag: "NewAge" });
      const given = givenOf([{ name: "AGE", ...age }]);
      // A number, as Loft hides no numbers. With a dot, as sops names the key when it refuses, which has none.
      const value = "54.3";
      const sealed = `printf 'port: ${value}\\n' > plain.yaml; ${SOPS} encrypt --age "$AGE" plain.yaml > sealed.yaml`;
      const { text } = yield* run(machine, `${sealed}\n${SOPS} decrypt sealed.yaml`, { cwd, given });
      expect(text.trim()).toBe(`port: ${value}`);
      expect(asked.filter(({ ref }) => ref === age.ref).map(({ use, at }) => [use._tag, at])).toEqual([
        ["Opening", machine.name],
      ]);
      yield* decide(({ ref }) => (ref === age.ref ? { isAllowed: false, why: "not this one" } : { isAllowed: true }));
      const refused = yield* run(machine, `${SOPS} decrypt sealed.yaml`, { cwd, given });
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain("[Loft: not this one]");
      expect(refused.text).not.toContain(value);
    }),
  );

  it.effect.skipIf(!hasSshd || !hasGpg)("open for gpg there, beside the person's own home of it, which stays", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { machine, cwd } = yield* overSsh();
      const { run } = yield* agentHere();
      const key = yield* newGpgKeyHere(cwd);
      const theirs = [
        `[ "$HOME" = ${cwd}/home ] || exit 1; mkdir -m 700 ~/.gnupg`,
        `gpg --batch --quiet --passphrase '' --quick-gen-key 'Anna <anna@harbour.example>' ed25519 sign never`,
        `gpgconf --kill all; (cd ~/.gnupg && sha256sum pubring.kbx trustdb.gpg) > before`,
      ].join("\n");
      expect(yield* run(machine, theirs, { cwd })).toMatchObject({ isError: false });
      const command = [
        `echo tide-word | gpg --batch --quiet -r "$KEY" -e | gpg --batch --quiet -d`,
        `gpg --batch --list-keys --with-colons 2> /dev/null | grep -o '<[^>]*>' | sort -u; echo "$GNUPGHOME" > made-home`,
      ].join("\n");
      const { text } = yield* run(machine, command, { cwd, given: givenOf([{ name: "KEY", ...key }]) });
      expect(text.trim().split("\n")).toEqual(["tide-word", "<anna@harbour.example>", "<mira@harbour.example>"]);
      // What was made for the command is gone once it is said to be over.
      const madeHome = (yield* fs.readFileString(`${cwd}/made-home`)).trim();
      expect([madeHome.endsWith("/home"), yield* fs.exists(madeHome)]).toEqual([true, false]);
      const look = `(cd ~/.gnupg && sha256sum pubring.kbx trustdb.gpg) | diff - before && echo same`;
      expect((yield* run(machine, look, { cwd })).text.trim()).toBe("same");
    }),
  );
});

// Without a server beside these, which would take up what they leave.
layer(TerminalsPlace, { excludeTestServices: true, timeout: "1 minute" })("a restart whose machine is away", (it) => {
  for (const isNamed of [true, false]) {
    it.effect.skipIf(!hasSshd)(
      `ends a kept command once its machine answers, its name ${isNamed ? "" : "not "}stored`,
      () =>
        Effect.gen(function* () {
          const { rows, stopAtStart } = yield* keptHere;
          const scope = yield* Effect.scope;
          const { job, cwd, listen, stop } = yield* Effect.gen(function* () {
            const { machine, ...machineHere } = yield* Scope.provide(overSsh(), scope);
            const { thread } = yield* agentHere();
            const options = {
              thread,
              environment: machine,
              cwd: machineHere.cwd,
              command: "echo $$ > program; exec sleep 300",
              operation: "sleep",
              callId: CallId.make("kept"),
              timeoutSeconds: 60,
              isInteractive: false,
              given: NOTHING_GIVEN,
              output: () => undefined,
              resumes: () => true,
            };
            const { reached, resume } = yield* stopAtStart("after");
            yield* Effect.forkScoped((yield* Terminals).run(options));
            yield* reached;
            yield* linesIn(`${machineHere.cwd}/program`, 1);
            if (isNamed) {
              yield* resume;
              yield* Effect.sync(() =>
                [...rows.terminals.values()].some(({ threadId, keptId }) => threadId === thread.id && keptId !== null),
              ).pipe(waitUntil("the name of the command", Boolean));
            }
            return { job: options, ...machineHere };
          }).pipe(inTerminals);
          yield* stop;
          const clock = yield* Clock.Clock;
          const later = clockWith(clock, { now: () => clock.currentTimeMillisUnsafe() + 120_000 });
          yield* Effect.gen(function* () {
            expect((yield* Effect.flip((yield* Terminals).run(job))).message).toContain("still be running");
            yield* listen;
            expect(yield* programEnd(`${cwd}/program`)).toBe(true);
          }).pipe(inTerminals, Effect.provideService(Clock.Clock, later));
        }).pipe(soon),
    );
  }
});

layer(TerminalsPlace, { excludeTestServices: true, timeout: "1 minute" })("an agent of SSH", (it) => {
  it.effect.skipIf(!hasSshd)("is forwarded again once the connection to its machine has broken", () =>
    Effect.gen(function* () {
      const { machine, cwd, breakOff } = yield* overSsh();
      const { run } = yield* agentHere();
      const key = yield* newKeyHere("broken");
      const command = [
        `ssh-add -L; echo >> progress; while ssh-add -l > /dev/null 2>&1; do sleep 0.1; done`,
        `until ssh-add -l > /dev/null 2>&1; do sleep 0.1; done; ssh-add -L`,
      ].join("\n");
      const running = yield* Effect.forkScoped(
        run(machine, command, { cwd, given: givenOf([{ name: "KEY", ...key }]) }),
      );
      yield* linesIn(`${cwd}/progress`, 1);
      yield* breakOff;
      const { text } = yield* Fiber.join(running);
      expect(text.split("\n").filter((line) => line.startsWith("ssh-"))).toEqual([
        key.value.publicKey,
        key.value.publicKey,
      ]);
    }).pipe(inTerminals, soon),
  );

  it.effect.skipIf(!hasSshd)("is forwarded for as long as a command runs, with the key that this was given alone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const command = [
        `echo "$SSH_AUTH_SOCK" > socket; env > environment; ssh-add -L; echo text > file`,
        `ssh-keygen -q -Y sign -n file -f <(echo "$KEY") file 2>&1 || echo "$KEY" > key.pub`,
        `echo >> progress; ${untilMade("go")}`,
        // The forward is made again some moments after the restart.
        `until ssh-add -l > /dev/null 2>&1; do sleep 0.1; done; echo after; ssh-add -L`,
      ].join("\n");
      // The machine outlives the server that begins the command.
      const begun = yield* Effect.scope;
      const { machine, cwd, thread, publicKey } = yield* Effect.gen(function* () {
        const over = yield* Effect.provideService(overSsh(), Scope.Scope, begun);
        const agent = yield* agentHere();
        const key = yield* newKeyHere("deploy");
        const given = givenOf([{ name: "KEY", ...key }]);
        const how = { cwd: over.cwd, given, callId: "deploys", isLeft: true };
        yield* Effect.forkScoped(agent.run(over.machine, command, how));
        yield* linesIn(`${over.cwd}/progress`, 1);
        return { ...over, thread: agent.thread, publicKey: key.value.publicKey };
      }).pipe(inTerminals);
      const result = yield* Effect.gen(function* () {
        yield* make(`${cwd}/go`);
        return yield* (yield* agentHere(thread)).run(machine, "", { callId: "deploys" });
      }).pipe(inTerminals, soon);
      expect(result.isError).toBe(false);
      // Before the restart and after, and not the one that the machine is reached with.
      expect(result.text.split("\n").filter((line) => line.startsWith("ssh-"))).toEqual([publicKey, publicKey]);
      expect(yield* fs.readFileString(`${cwd}/environment`)).toContain(`HOME=${cwd}/home`);
      const socket = (yield* fs.readFileString(`${cwd}/socket`)).trim();
      yield* fs.exists(socket).pipe(waitUntil("the socket of the agent to go", (yes) => !yes));
    }),
  );
});
