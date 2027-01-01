import { CallId } from "@loft/domain/CallId";
import { FolderId } from "@loft/domain/ProjectFolder";
import { TerminalId } from "@loft/domain/Terminal";
import { makeLeapingClock } from "@loft/domain/testing/leapingClock";
import { waitUntil } from "@loft/domain/testing/waiting";
import { answerIn } from "@loft/domain/ToolFacts";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { NOTHING_GIVEN } from "../src/credentials/given.ts";
import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { EnvironmentFiles } from "../src/environments/EnvironmentFiles.ts";
import { EnvironmentPrograms } from "../src/environments/EnvironmentPrograms.ts";
import { makeEnvironmentPrograms } from "../src/environments/EnvironmentProgramsLive.ts";
import { unavailable } from "../src/environments/failures.ts";
import { Machines } from "../src/machines/Machines.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { changeIn } from "../src/blobs/StorageStoreTest.ts";
import { hastened } from "./support/hastened.ts";
import { rowsHere } from "./support/kits/machinesHere.ts";
import {
  arrived,
  awake,
  bringProvider,
  endMachines,
  folders,
  KEEPS_ALL,
  KEEPS_DISK,
  later,
  machine,
  made,
} from "./support/kits/machinery.ts";
import type { Folders } from "./support/kits/machinery.ts";
import {
  agentHere,
  anotherTerminals,
  inTerminals,
  keptHere,
  folderHere,
  localHere,
  localIn,
  TerminalsHere,
  TerminalsPlace,
} from "./support/kits/terminalsHere.ts";
import { readingLate } from "./support/lateReader.ts";
import { linesIn, make, programEnd, untilMade } from "./support/plain.ts";

endMachines();

// What an agent makes of its commands, and how a person stops them, is in `commands.test.ts`.

const FOLDER = { id: FolderId.make("folder"), isRepository: false, remote: null, isMain: false };
const typed = (data: string) => ({ _tag: "Input", data }) as const;
const asked = { cwd: "~", timeout: Duration.seconds(20), maxSize: 1000 };
const ticking = (cwd: string) =>
  `cd ${cwd}; for i in 1 2 3 4 5 6; do echo tick-$i | tee -a log; sleep 0.2; done; echo finished`;
/** The home folder of a machine that is made of folders. */
const homeOf = Effect.fnUntraced(function* (of: Folders, id: string) {
  return `${(yield* made(of)).find(({ label }) => label === id)?.folder}/home`;
});

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("a command of an agent", (it) => {
  it.effect("keeps colors beside a failed command's plain answer and masks across them", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const { run } = yield* agentHere();
      const secret = Redacted.make("tide-word-1234");
      const given = { ...NOTHING_GIVEN, env: { TOKEN: secret }, hidden: [secret] };
      const command = `printf '%s\\033[31m%s\\033[0m %s %s' "\${TOKEN:0:5}" "\${TOKEN:5}" "$TERM" "$COLORTERM"; exit 1`;
      expect(yield* run(here, command, { given })).toMatchObject({
        text: "************** xterm-256color truecolor\n\nExit code 1",
        sgr: [
          [5, "31"],
          [14, "0"],
        ],
      });
    }),
  );

  it.effect("answers with what it printed and how it ended, whatever it printed of that", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const { run } = yield* agentHere();
      expect(yield* run(here, "echo why; exit 3")).toMatchObject({
        isError: true,
        text: "why\n\nExit code 3",
        exitCode: 3,
        answer: { start: 0, end: 3 },
      });
      const fine = yield* run(here, "echo '(no output)'; echo 'Exit code 9'");
      const failed = yield* run(here, "echo 'Exit code 9'; exit 3");
      expect([fine, failed]).toMatchObject([
        { isError: false, exitCode: 0 },
        { isError: true, exitCode: 3 },
      ]);
      expect([fine, failed].map((result) => answerIn(result.text, result))).toEqual([
        "(no output)\nExit code 9",
        "Exit code 9",
      ]);
    }),
  );

  it.effect("answers with the end of what it printed, however much that is", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const { run } = yield* agentHere();
      const { text } = yield* run(here, "head -c 60000 /dev/zero | tr '\\0' x; echo; echo the end");
      expect([text.startsWith("[Only the end is shown"), text.slice(-9)]).toEqual([true, "x\nthe end"]);
      expect(text.length).toBeLessThan(60_000);
    }),
  );

  it.effect("runs in the folder that it names, and in none in the place of one that is not there", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const { run } = yield* agentHere();
      expect(yield* run(here, "pwd -P", { cwd: here.cwd })).toMatchObject({ isError: false, text: here.cwd });
      expect(yield* run(here, "pwd", { cwd: `${here.cwd}/missing` })).toMatchObject({ isError: true });
    }),
  );

  it.effect("runs in another shell only behind what holds back commands that leave nothing", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const terminals = yield* Terminals;
      const { thread } = yield* agentHere();
      const shell = `${here.cwd}/zsh`;
      yield* (yield* FileSystem.FileSystem).symlink("/bin/bash", shell);
      const end = yield* terminals.run({
        thread,
        callId: CallId.make("held"),
        environment: here,
        command: 'cat; echo "$0 is $HELD"; exit 3',
        shell,
        within: ["env", "HELD=held back"],
        isInteractive: false,
        given: NOTHING_GIVEN,
        output: () => undefined,
        resumes: () => false,
      });
      expect(end).toEqual({ output: `${shell} is held back\n`, exitCode: 3 });
    }),
  );

  it.effect("has no exit code where it was killed, and says why it ended", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const { thread, run } = yield* agentHere();
      const { clock, passNext } = makeLeapingClock();
      const command = `echo $$ > ${here.cwd}/pid; printf '  \\033[31mbegun\\033[0m\\n'; exec sleep 600`;
      const running = yield* Effect.forkChild(
        Effect.provideService(run(here, command, { timeout: 60 }), Clock.Clock, clock),
      );
      const terminals = yield* Terminals;
      yield* terminals.commands(thread).pipe(
        Effect.flatMap(Effect.forEach(({ id }) => terminals.text(id))),
        waitUntil("what it prints", (all) => all.join("").includes("begun")),
      );
      yield* Effect.andThen(
        passNext("1 minute"),
        Effect.sync(() => running.pollUnsafe()),
      ).pipe(waitUntil("its time to be over", (exit) => exit !== undefined));
      const result = yield* Fiber.join(running);
      expect(result).toMatchObject({ isError: true, text: "begun\n\nKilled after 60 seconds" });
      expect(result.sgr?.[0]).toEqual([0, "31"]);
      expect(result).not.toHaveProperty("exitCode");
      // All of the text is shown then, and so what became of it.
      expect(result).not.toHaveProperty("answer");
      expect(yield* programEnd(`${here.cwd}/pid`)).toBe(true);
    }),
  );

  it.effect("has nothing to read, so that it does not wait for what nobody types", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const { run } = yield* agentHere();
      // Those would wait for good, and fail like this.
      const answers = yield* Effect.forEach(
        [
          "f=$(ls | grep no-such-file | head -1); wc -l $f; sed -n 1,260p $f",
          "cat; echo over",
          "read -r name; echo \"$? '$name'\"",
          "printf 'a\\nb\\n' | wc -l; cat <<END\nhere\nEND",
        ],
        (command) => run(here, command, { timeout: 20, cwd: here.cwd }),
        { concurrency: "unbounded" },
      );
      expect(answers.map(({ isError }) => isError)).toEqual([false, false, false, false]);
      expect(answers.map(({ text }) => text.trim().split(/\s+/).join(" "))).toEqual(["0", "over", "1 ''", "2 here"]);
    }),
  );

  it.effect("has a terminal of its own, for its size and for what asks there", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const here = yield* localHere;
      const { thread, run } = yield* agentHere();
      const command = `cd ${here.cwd}; test -t 1 && stty size </dev/tty; echo > log; read -r word </dev/tty; echo "heard $word"`;
      const running = yield* Effect.forkChild(run(here, command));
      yield* linesIn(`${here.cwd}/log`, 1);
      const [terminal] = yield* terminals.commands(thread);
      yield* terminals.write((yield* Effect.fromNullishOr(terminal)).id, typed("plum\r"));
      expect((yield* Fiber.join(running)).text).toMatch(/^32 120\n[^]*heard plum$/);
    }),
  );

  it.effect("reads what a person types where it is meant for them", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const here = yield* localHere;
      const { thread, run } = yield* agentHere();
      const command = `cd ${here.cwd}; echo > log; read -r -p "Name? " name; echo "hello $name"`;
      const running = yield* Effect.forkChild(run(here, command, { interactive: true }));
      yield* linesIn(`${here.cwd}/log`, 1);
      const [terminal] = yield* terminals.commands(thread);
      yield* terminals.write((yield* Effect.fromNullishOr(terminal)).id, typed("Mira\r"));
      expect((yield* Fiber.join(running)).text).toContain("hello Mira");
    }),
  );

  it.effect("is interrupted by a person, and has what it printed until then", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const here = yield* localHere;
      const { thread, run } = yield* agentHere();
      const running = yield* Effect.forkChild(run(here, `echo begun; echo > ${here.cwd}/log; exec sleep 60`));
      yield* linesIn(`${here.cwd}/log`, 1);
      const [terminal] = yield* terminals.commands(thread);
      yield* terminals.write((yield* Effect.fromNullishOr(terminal)).id, typed("\u0003"));
      expect((yield* Fiber.join(running)).text).toMatch(/^begun\n[^]*Exit code 130$/);
    }),
  );

  it.effect("ends with its call, but for one that goes on later, and has one terminal for that", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const here = yield* localHere;
      const { thread, run } = yield* agentHere();
      const working = (name: string) =>
        `cd ${here.cwd}; echo $$ > ${name}; while [ ! -e go ]; do echo >> ${name}-log; sleep 0.1; done; echo over`;
      const stopped = yield* Effect.forkChild(run(here, working("stopped")));
      const left = yield* Effect.forkChild(run(here, working("left"), { callId: "goes-on", isLeft: true }));
      yield* linesIn(`${here.cwd}/stopped-log`, 1);
      yield* linesIn(`${here.cwd}/left-log`, 1);
      yield* Fiber.interruptAll([stopped, left]);
      expect(yield* programEnd(`${here.cwd}/stopped`)).toBe(true);
      yield* make(`${here.cwd}/go`);
      // Not run again: it would write its number anew.
      yield* (yield* FileSystem.FileSystem).remove(`${here.cwd}/left`);
      expect(yield* run(here, working("left"), { callId: "goes-on" })).toMatchObject({ isError: false, text: "over" });
      expect(yield* (yield* FileSystem.FileSystem).exists(`${here.cwd}/left`)).toBe(false);
      expect((yield* terminals.commands(thread)).map(({ state }) => state)).toEqual(["exited", "exited"]);
    }),
  );

  it.effect("shows nothing of the secrets that it was given, which are forgotten with its end", () =>
    Effect.gen(function* () {
      const { rows } = yield* keptHere;
      const here = yield* localHere;
      const { thread, run } = yield* agentHere();
      const secret = Redacted.make("tide-word-1234");
      const given = { ...NOTHING_GIVEN, env: { TOKEN: secret }, hidden: [secret] };
      const sealed = () => [...rows.terminals.values()].filter(({ threadId }) => threadId === thread.id);
      const command = `echo "it is $TOKEN" | tee ${here.cwd}/log; ${untilMade(`${here.cwd}/go`)}`;
      const running = yield* Effect.forkChild(run(here, command, { given }));
      yield* linesIn(`${here.cwd}/log`, 1);
      expect(sealed().map((one) => one.sealed !== null && !Buffer.from(one.sealed).includes("tide-word"))).toEqual([
        true,
      ]);
      yield* make(`${here.cwd}/go`);
      expect((yield* Fiber.join(running)).text).toBe(`it is ${"*".repeat(14)}`);
      expect(yield* (yield* FileSystem.FileSystem).readFileString(`${here.cwd}/log`)).toContain("tide-word-1234");
      expect(sealed().map((one) => one.sealed)).toEqual([null]);
    }),
  );
});

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("what is printed as nobody reads", (it) => {
  it.effect("comes all the same where the reader comes only after the end of a command", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const of = yield* folders();
      yield* bringProvider(of, readingLate);
      const { box, projectId } = yield* awake(of);
      const { thread, run } = yield* agentHere({ ...(yield* agentHere()).thread, projectId });
      const results = yield* Effect.forEach(
        ["echo here", "echo why >&2; exit 3", "true"],
        (command) => run(box, command),
        { concurrency: "unbounded" },
      );
      expect(results).toMatchObject([
        { isError: false, text: "here", exitCode: 0, answer: { start: 0, end: 4 } },
        { isError: true, text: "why\n\nExit code 3", exitCode: 3, answer: { start: 0, end: 3 } },
        { isError: false, text: "(no output)", exitCode: 0, answer: { start: 0, end: 0 } },
      ]);
      const texts = yield* Effect.forEach(yield* terminals.commands(thread), ({ id }) => terminals.text(id));
      expect(texts.toSorted()).toEqual(["", "here\n", "why\n"]);

      // So it does for programs of the server's own.
      const { print } = yield* EnvironmentPrograms;
      expect(yield* print(box, ["sh", "-c", "echo out; echo err >&2; exit 4"], asked)).toEqual({
        exitCode: 4,
        text: "out\n",
        isCut: false,
        error: "err\n",
      });
      yield* print(box, ["sh", "-c", "mkdir d; echo > d/run; chmod +x d/run"], asked);
      const { files } = yield* (yield* EnvironmentFiles).filesAt(box, "d", 10);
      expect(files.map(({ isExecutable }) => isExecutable)).toEqual([true]);
    }),
  );

  it.effect("is said to be lost where nobody can know whether there was something", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const { run } = yield* agentHere();
      // All that runs in the terminal, with what would have told how it ended.
      expect((yield* run(here, "kill -9 0")).text).toContain("Loft may have lost some of what this printed");
      const { print } = yield* EnvironmentPrograms;
      const program = yield* Effect.flip(print(here, ["sh", "-c", "kill -9 0"], asked));
      expect(program.message).toContain("what it printed at the end was lost");
    }),
  );
});

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("a program of the server's own", (it) => {
  it.effect("says of an environment that cannot be reached why, and of all else what is wrong with it", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      yield* (yield* FileSystem.FileSystem).writeFileString(`${here.cwd}/file`, "a");
      const { print } = yield* EnvironmentPrograms;
      const connections = yield* EnvironmentConnections;
      const asleep = yield* makeEnvironmentPrograms().pipe(
        Effect.provideService(EnvironmentConnections, {
          ...connections,
          opened: () => Effect.fail(unavailable(here, "Asleep", "it is asleep")),
        }),
      );
      expect(yield* Effect.flip(asleep.print(here, ["true"], asked))).toMatchObject({
        _tag: "EnvironmentUnavailable",
        reason: { _tag: "Asleep" },
      });
      const wrong = yield* Effect.forEach([`${here.cwd}/none`, `${here.cwd}/file`], (cwd) =>
        Effect.flip(print(here, ["true"], { ...asked, cwd })),
      );
      expect(wrong.map(({ _tag }) => _tag)).toEqual(["FileFailed", "FileFailed"]);
      const missing = yield* Effect.flip(print(here, ["loft-has-no-such-program"], asked));
      expect(missing.message).toContain("loft-has-no-such-program did not run");
    }),
  );
});

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("a person's shell", (it) => {
  it.effect("is at work while something runs in it, also behind it, and else at rest", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const here = yield* localHere;
      const { projectId } = yield* agentHere();
      const { id } = yield* terminals.open(projectId, here);
      const comes = (isAtWork: boolean) =>
        terminals.isAtWork(id).pipe(waitUntil(isAtWork ? "work" : "rest", (is) => is === isAtWork));
      yield* terminals.write(id, typed(`cd ${here.cwd}; echo > begun\r`));
      yield* linesIn(`${here.cwd}/begun`, 1);
      yield* comes(false);
      yield* terminals.write(id, typed("cat > log\r"));
      // What is typed before that would still go to the shell.
      yield* comes(true);
      yield* terminals.write(id, typed("one\rtwo\r"));
      // By then it writes elsewhere, and only listens to the terminal.
      yield* linesIn(`${here.cwd}/log`, 2);
      expect(yield* terminals.isAtWork(id)).toBe(true);
      yield* terminals.write(id, typed("\u0004"));
      yield* comes(false);
      yield* terminals.write(id, typed("sleep 300 > log 2>&1 & echo > behind\r"));
      yield* linesIn(`${here.cwd}/behind`, 1);
      expect(yield* terminals.isAtWork(id)).toBe(true);
      yield* terminals.write(id, typed("kill $!\r"));
      yield* comes(false);
      yield* terminals.close(id);
      expect(yield* terminals.isAtWork(id)).toBe(false);
    }),
  );

  it.effect("begins where the project does or in a folder that they chose, and nowhere else", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const terminals = yield* Terminals;
      const { begins } = yield* keptHere;
      const here = yield* localHere;
      const { projectId } = yield* agentHere();
      const [main, other] = [`${here.cwd}/main`, `${here.cwd}/other`];
      yield* fs.makeDirectory(main);
      yield* fs.makeDirectory(other);
      begins.set(projectId, { path: main, isOfProject: true });
      const shellIn = Effect.fnUntraced(function* (path?: string) {
        const folder = path === undefined ? undefined : { ...FOLDER, environmentId: here.id, path };
        const { id, title } = yield* terminals.open(projectId, here, { folder });
        const answer = `${here.cwd}/${crypto.randomUUID()}`;
        yield* terminals.write(id, typed(`pwd > ${answer}\r`));
        yield* linesIn(answer, 1);
        yield* terminals.close(id);
        return { title, cwd: (yield* fs.readFileString(answer)).trim() };
      });
      expect([yield* shellIn(), yield* shellIn(other)]).toEqual([
        { title: "main", cwd: main },
        { title: "other", cwd: other },
      ]);
      yield* fs.remove(main, { recursive: true });
      expect((yield* Effect.flip(terminals.open(projectId, here))).message).toBe(`The folder ${main} no longer exists`);
      // Below a link to itself nobody can look, also not root.
      yield* fs.symlink(`${here.cwd}/loop`, `${here.cwd}/loop`);
      begins.set(projectId, { path: `${here.cwd}/loop/inner`, isOfProject: false });
      expect((yield* Effect.flip(terminals.open(projectId, here))).message).toContain(
        `The folder ${here.cwd}/loop/inner can't be read: `,
      );
      expect(yield* terminals.shells(projectId)).toEqual([]);
    }),
  );

  it.effect("goes on after a sleep that keeps programs, and is lost after one that does not", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const [terminals, machines] = [yield* Terminals, yield* Machines];
      const states = Effect.fnUntraced(function* (of: Folders) {
        yield* bringProvider(of);
        const { projectId, box } = yield* awake(of);
        const { id } = yield* terminals.open(projectId, box);
        const log = `${yield* homeOf(of, box.id)}/log`;
        yield* terminals.write(id, typed("kept=yes; echo >> ~/log\r"));
        yield* linesIn(log, 1);
        yield* machines.update(box.id, { wanted: "cold" });
        yield* arrived(box.id, "cold");
        const during = yield* Effect.map(terminals.get(id), ({ state }) => state).pipe(
          // Not at once: whoever follows it has to hear of it first.
          waitUntil("the shell to be lost", (state) => of.can.suspend || state !== "running"),
        );
        yield* machines.update(box.id, { wanted: "hot" });
        yield* arrived(box.id, "hot");
        if (during === "running") {
          yield* terminals.write(id, typed("echo $kept >> ~/log\r")).pipe(
            Effect.andThen(fs.readFileString(log)),
            waitUntil("the shell to know what it knew", (text) => text.includes("yes")),
          );
        }
        return [during, (yield* terminals.get(id)).state];
      });
      expect(
        yield* Effect.all([Effect.flatMap(folders(KEEPS_ALL), states), Effect.flatMap(folders(KEEPS_DISK), states)], {
          concurrency: "unbounded",
        }),
      ).toEqual([
        ["running", "running"],
        ["lost", "lost"],
      ]);
    }),
  );

  it.effect("keeps its machine awake while somebody types", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const terminals = yield* Terminals;
      const { projectId, box } = yield* awake(of);
      const { id } = yield* terminals.open(projectId, box);
      // As if nobody had been there for some minutes.
      const { machines } = yield* rowsHere;
      const lastActiveAt = (machines.get(box.id)?.lastActiveAt ?? 0) - Duration.toMillis("5 minutes");
      changeIn(machines, box.id, () => true, { lastActiveAt });
      const before = (yield* machine(box.id))?.next?.at ?? 0;
      yield* terminals.write(id, typed("\r"));
      expect(((yield* machine(box.id))?.next?.at ?? 0) - before).toBeGreaterThanOrEqual(5 * 60_000);
    }),
  );
});

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("what runs in a machine", (it) => {
  it.effect("keeps it awake, but only for as long as the settings say", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const of = yield* folders(KEEPS_DISK);
      yield* bringProvider(of);
      const { box } = yield* awake(of, { retention: { longestRunHours: 1 } });
      const { thread, run } = yield* agentHere();
      const running = yield* Effect.forkChild(run(box, "echo going | tee ~/log; sleep 60"));
      yield* linesIn(`${yield* homeOf(of, box.id)}/log`, 1);
      yield* Effect.flatMap(
        terminals.commands(thread),
        Effect.forEach(({ id }) => terminals.text(id)),
      ).pipe(waitUntil("what the command printed to be stored", (all) => all.join("").includes("going")));
      yield* later("50 minutes");
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "hot" });
      yield* later("80 minutes");
      const result = yield* Fiber.join(running);
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/^going\n\nbox\d+-\w+ was put to sleep while this ran/);
      expect(yield* arrived(box.id, "cold")).toMatchObject({ state: "cold" });
    }),
  );

  it.effect.each([
    { what: "goes on", isLost: false },
    { what: "is not begun later", isLost: true },
  ])("$what where the machine was put to sleep before it answered", ({ isLost }) =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const of = yield* folders();
      const command = `echo > ~/ran; ${untilMade("~/go")}; echo two`;
      const isAsked = yield* Latch.make();
      yield* bringProvider(of, (provider) => ({
        ...provider,
        open: Effect.fnUntraced(function* (ref, argv, on) {
          let isCut = false;
          const program = yield* provider.open(ref, argv, {
            ...on,
            stdout: (bytes) => {
              if (!isCut) {
                on.stdout(bytes);
              }
            },
          });
          return {
            ...program,
            write: (bytes) =>
              Effect.suspend(() => {
                if (new TextDecoder().decode(bytes).includes(command)) {
                  isCut = true;
                  isAsked.openUnsafe();
                }
                return isCut && isLost ? Effect.void : program.write(bytes);
              }),
          };
        }),
      }));
      const { box } = yield* awake(of);
      const home = yield* homeOf(of, box.id);
      const { thread, run } = yield* agentHere();
      const running = yield* Effect.forkScoped(run(box, command));
      yield* isLost ? isAsked.await : linesIn(`${home}/ran`, 1);
      yield* (yield* Machines).update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      expect(yield* Fiber.join(running)).toMatchObject({
        isError: true,
        text: expect.stringMatching(/was put to sleep while this ran$/),
      });
      const { id } = yield* Effect.flatMap(terminals.commands(thread), ([one]) => Effect.fromNullishOr(one));
      yield* make(`${home}/go`);
      yield* (yield* Machines).update(box.id, { wanted: "hot" });
      const { state } = yield* terminals.get(id).pipe(waitUntil("its end", (now) => now.state !== "running"));
      expect({
        state,
        text: (yield* terminals.text(id)).trim(),
        hasRun: yield* (yield* FileSystem.FileSystem).exists(`${home}/ran`),
      }).toEqual(isLost ? { state: "lost", text: "", hasRun: false } : { state: "exited", text: "two", hasRun: true });
    }),
  );

  it.effect("was never begun where it was over before the machine answered", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const of = yield* folders();
      const answers = yield* Latch.make(true);
      yield* bringProvider(of, (provider) => ({
        ...provider,
        open: (ref, argv, on) => Effect.andThen(answers.await, provider.open(ref, argv, on)),
      }));
      // Loft goes into it to make it ready, so it stops answering only after that.
      const { box } = yield* awake(of);
      yield* answers.close;
      const { thread, run } = yield* agentHere();
      const running = yield* Effect.forkChild(run(box, "echo > ~/ran", { timeout: 1 }));
      yield* terminals
        .commands(thread)
        .pipe(waitUntil("the command to be over", (all) => all.some(({ state }) => state !== "running")));
      yield* answers.open;
      expect(yield* Fiber.join(running)).toMatchObject({
        isError: true,
        text: expect.stringContaining("Killed after 1 seconds"),
      });
      // Had it been started, it would have been long before that.
      expect((yield* run(box, "sleep 1; ls ~")).text).not.toContain("ran");
    }),
  );

  it.effect("ends as it goes to sleep, and before an archive too, where its memory is not kept", () =>
    Effect.gen(function* () {
      const of = yield* folders(KEEPS_DISK);
      const isGoing = yield* Deferred.make<void>();
      yield* bringProvider(of, (provider) => ({
        ...provider,
        destroy: (ref) => Effect.andThen(Deferred.await(isGoing), provider.destroy(ref)),
      }));
      const [terminals, machines] = [yield* Terminals, yield* Machines];
      const { projectId, box } = yield* awake(of);
      // Outside of the machine's folder, which is gone after the archive.
      const outside = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const tick = Effect.fnUntraced(function* (name: string) {
        const pid = `${outside}/${name}`;
        const { id } = yield* terminals.open(projectId, box);
        yield* terminals.write(id, typed(`echo $$ > ${pid}; while sleep 0.1; do echo >> ${pid}-log; done\r`));
        yield* linesIn(`${pid}-log`, 2);
        return pid;
      });
      const first = yield* tick("first");
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      expect(yield* programEnd(first)).toBe(true);
      yield* machines.update(box.id, { wanted: "hot" });
      yield* arrived(box.id, "hot");
      const second = yield* tick("second");
      yield* machines.update(box.id, { wanted: "archived" });
      yield* machine(box.id).pipe(waitUntil("an archive", (now) => now?.archive !== null));
      expect(yield* programEnd(second)).toBe(true);
      yield* Deferred.succeed(isGoing, undefined);
      yield* arrived(box.id, "archived");
    }),
  );
});

layer(TerminalsPlace, { excludeTestServices: true, timeout: "1 minute" })("terminals over a restart", (it) => {
  it.effect("go on with a command that ran meanwhile, without running it again", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const { here, thread } = yield* Effect.gen(function* () {
        const local = yield* localIn(cwd);
        const agent = yield* agentHere();
        yield* Effect.forkScoped(agent.run(local, ticking(local.cwd), { callId: "ticks", isLeft: true }));
        yield* linesIn(`${local.cwd}/log`, 2);
        return { here: local, thread: agent.thread };
      }).pipe(inTerminals);
      const result = yield* Effect.flatMap(agentHere(thread), ({ run }) =>
        run(here, ticking(here.cwd), { callId: "ticks" }),
      ).pipe(inTerminals);
      expect(yield* linesIn(`${here.cwd}/log`, 6)).toBe(6);
      expect(result).toMatchObject({ isError: false, exitCode: 0 });
      expect(result.text.split("\n")).toEqual(["tick-1", "tick-2", "tick-3", "tick-4", "tick-5", "tick-6", "finished"]);
    }),
  );

  it.effect("go on with a command whose connection went as it began, without running it again", () =>
    Effect.gen(function* () {
      const { cutNextStart } = yield* keptHere;
      const cwd = yield* folderHere;
      const result = yield* Effect.gen(function* () {
        const here = yield* localIn(cwd);
        const { run } = yield* agentHere();
        yield* cutNextStart;
        return yield* run(here, `echo >> ${cwd}/log; echo over`);
        // It looks again after five seconds.
      }).pipe(inTerminals, Effect.provideService(Clock.Clock, hastened("5 seconds")));
      expect(result).toMatchObject({ isError: false, text: "over" });
      expect(yield* linesIn(`${cwd}/log`, 1)).toBe(1);
    }),
  );

  it.effect("have what a command printed after its server was gone, though its machine comes later", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const { box, thread, folder } = yield* Effect.gen(function* () {
        yield* bringProvider(of, readingLate);
        const { box: made_ } = yield* awake(of);
        const agent = yield* agentHere();
        const home = yield* homeOf(of, made_.id);
        const how = { callId: "late", isLeft: true };
        yield* Effect.forkScoped(agent.run(made_, `echo >> log; ${untilMade("go")}; echo two`, how));
        yield* linesIn(`${home}/log`, 1);
        return { box: made_, thread: agent.thread, folder: home };
      }).pipe(inTerminals);
      const result = yield* Effect.gen(function* () {
        yield* bringProvider(of, readingLate);
        yield* make(`${folder}/go`);
        const { run } = yield* agentHere(thread);
        return yield* run(box, "", { callId: "late" });
        // It looks every five seconds whether the machine answers again.
      }).pipe(inTerminals, Effect.provideService(Clock.Clock, hastened("5 seconds")));
      expect(result).toMatchObject({ isError: false, text: "two" });
    }),
  );

  it.effect("have a person's shell as it was, and forget it when it is closed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* folderHere;
      const { here, projectId, id } = yield* Effect.gen(function* () {
        const terminals = yield* Terminals;
        const local = yield* localIn(cwd);
        const project = (yield* agentHere()).projectId;
        const shell = yield* terminals.open(project, local);
        yield* terminals.write(shell.id, typed(`cd ${local.cwd}; kept=yes; echo > log\r`));
        yield* linesIn(`${local.cwd}/log`, 1);
        return { here: local, projectId: project, id: shell.id };
      }).pipe(inTerminals);
      const left = yield* Effect.gen(function* () {
        const terminals = yield* Terminals;
        yield* terminals.watch(id).pipe(Stream.take(1), Stream.runDrain);
        // Typed once, at once: the server may still be on its way to it.
        yield* terminals.write(id, typed("echo $kept > answer\r"));
        yield* linesIn(`${here.cwd}/answer`, 1);
        expect(yield* fs.readFileString(`${here.cwd}/answer`)).toBe("yes\n");
        yield* terminals.close(id);
        return yield* terminals.shells(projectId);
      }).pipe(inTerminals);
      expect(left).toEqual([]);
    }),
  );

  it.effect("have a plugin's program on their own computer as it was, which nobody else can speak of", () =>
    Effect.gen(function* () {
      const id = TerminalId.make(crypto.randomUUID());
      const command = 'while read -r line; do echo "$((count += 1)) $line"; done';
      const printed = (count: number) =>
        Effect.flatMap(Terminals, ({ text }) => text(id)).pipe(
          waitUntil("what it answers", (all) => all.includes(`${count} line`)),
        );
      yield* Effect.gen(function* () {
        const terminals = yield* Terminals;
        yield* terminals.openOwn({ id, title: "web-1", command });
        yield* terminals.write(id, typed("line\r"));
        yield* printed(1);
      }).pipe(inTerminals);
      yield* Effect.gen(function* () {
        const terminals = yield* Terminals;
        yield* terminals.write(id, typed("line\r"));
        expect(yield* printed(2)).toContain("1 line");
        expect(yield* terminals.own(id)).toEqual({ state: "running", exitCode: null });
        expect(yield* Effect.flip(terminals.get(id))).toMatchObject({ _tag: "NotFound" });
        yield* terminals.closeOwn(id);
        expect([yield* terminals.own(id), yield* terminals.text(id)]).toEqual([undefined, ""]);
      }).pipe(inTerminals);
    }),
  );

  it.effect("are followed by one of two servers, and by the other one once somebody types there", () =>
    Effect.gen(function* () {
      const [one, other] = [yield* anotherTerminals, yield* anotherTerminals];
      const { rows } = yield* keptHere;
      const { here, id } = yield* Effect.gen(function* () {
        const local = yield* localHere;
        const { projectId } = yield* agentHere();
        const shell = yield* (yield* Terminals).open(projectId, local);
        return { here: local, id: shell.id };
      }).pipe(Effect.provideContext(one));
      const follower = Effect.sync(() => rows.followers.get(id)?.server);
      const before = yield* follower;
      // What is typed before the shell asks for it is printed twice.
      yield* Effect.flatMap(Terminals, ({ text }) => text(id)).pipe(
        Effect.provideContext(one),
        waitUntil("the shell to ask", (text) => text !== ""),
      );
      yield* Effect.flatMap(Terminals, ({ write }) => write(id, typed(`echo typed > ${here.cwd}/log\r`))).pipe(
        Effect.provideContext(other),
      );
      yield* linesIn(`${here.cwd}/log`, 1);
      const after = yield* follower;
      expect([before === undefined, after === undefined, before === after]).toEqual([false, false, false]);
      const seen = yield* Effect.flatMap(Terminals, ({ text }) => text(id)).pipe(
        Effect.provideContext(one),
        waitUntil("the other one to have kept it", (text) => text.includes("echo typed")),
      );
      // Nothing is stored twice.
      expect(seen.split("echo typed").length - 1).toBe(1);
    }),
  );

  it.effect("openAlone wakes an asleep sandbox, resumes the same shell, and closeAlone refuses while asleep", () =>
    Effect.gen(function* () {
      const of = yield* folders(KEEPS_ALL);
      yield* bringProvider(of);
      const [terminals, machines] = [yield* Terminals, yield* Machines];
      const { box } = yield* awake(of);
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      const first = yield* terminals.openAlone(box);
      const second = yield* terminals.openAlone(box);
      expect(second).toBe(first);
      expect((yield* machine(box.id))?.state).toBe("hot");
      expect(yield* terminals.own(first)).toEqual({ state: "running", exitCode: null });
      expect(yield* Effect.flip(terminals.get(first))).toMatchObject({ _tag: "NotFound" });
      // Putting a program-keeping sandbox to sleep must prevent closeAlone from silently dropping the row.
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      expect(yield* Effect.flip(terminals.closeAlone(box.id))).toMatchObject({ _tag: "EnvironmentUnavailable" });
      expect(yield* terminals.own(first)).toEqual({ state: "running", exitCode: null });
      // Once awake again, closeAlone kills and forgets it.
      yield* machines.update(box.id, { wanted: "hot" });
      yield* arrived(box.id, "hot");
      yield* terminals.closeAlone(box.id);
      expect([yield* terminals.own(first), yield* terminals.text(first)]).toEqual([undefined, ""]);
    }).pipe(inTerminals),
  );
});
