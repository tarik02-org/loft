import { waitUntil } from "@loft/domain/testing/waiting";
import * as Tool from "@loft/engine/Tool";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Terminals } from "../src/terminals/Terminals.ts";
import {
  agentHere,
  folderHere,
  inTerminals,
  localHere,
  localIn,
  TerminalsHere,
  TerminalsPlace,
} from "./support/kits/terminalsHere.ts";
import { makeLeapingClock } from "@loft/domain/testing/leapingClock";
import { listenAt } from "./support/localServer.ts";

// Commands that stand at a question, in real terminals. When they are looked at is in `commandSilence.test.ts`, what is
// known for a question in `terminalQuestions.test.ts`, and what agents are told in `bench.test.ts`.

type Agent = Effect.Success<ReturnType<typeof agentHere>>;
type Ran = Parameters<Agent["run"]>;

/** Runs a command, and has who asks know when it is silent. */
const watching = Effect.fnUntraced(function* ({ thread, run }: Agent, ...ran: Ran) {
  // What a terminal is asked has ten seconds, which are not to pass here.
  const { clock, pass, passNext } = makeLeapingClock({ from: 11_000 });
  const told: Array<Tool.Silence> = [];
  let current: Tool.Silence | undefined;
  const running = yield* run(...ran).pipe(
    Effect.provideService(
      Tool.CallSilences,
      (silence) => (quiet) =>
        Effect.suspend(() => {
          told.push(silence);
          current = silence;
          return quiet;
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              current = undefined;
            }),
          ),
        ),
    ),
    Effect.provideService(Clock.Clock, clock),
    Effect.forkScoped,
  );
  const terminals = yield* Terminals;
  const id = Effect.gen(function* () {
    const [one] = yield* terminals.commands(thread).pipe(waitUntil("a terminal", (all) => all.length > 0));
    return (yield* Effect.fromNullishOr(one)).id;
  });
  return {
    told,
    running,
    pass,
    /** Until it asks something. */
    asked: Effect.andThen(
      passNext("30 seconds"),
      Effect.sync(() => current),
    ).pipe(waitUntil("a question", (silence) => silence?.question !== undefined)),
    printed: (text: string) =>
      id.pipe(
        Effect.flatMap(terminals.text),
        waitUntil(text, (all) => all.includes(text)),
      ),
    /** As a person does. */
    types: (data: string) => Effect.flatMap(id, (one) => terminals.write(one, { _tag: "Input", data })),
  };
});

/** A host of repositories that lets nobody in without a login. */
const gitHost = Effect.gen(function* () {
  const tried: Array<string> = [];
  const context = yield* Layer.build(
    HttpRouter.serve(
      HttpRouter.add(
        "GET",
        "/*",
        Effect.map(HttpServerRequest.HttpServerRequest, ({ headers }) => {
          const { authorization } = headers;
          if (authorization === undefined) {
            return HttpServerResponse.empty({ status: 401, headers: { "WWW-Authenticate": 'Basic realm="here"' } });
          }
          tried.push(Buffer.from(authorization.replace("Basic ", ""), "base64").toString());
          return HttpServerResponse.empty({ status: 404 });
        }),
      ),
      { disableListenLog: true, disableLogger: true },
    ).pipe(Layer.provideMerge(listenAt(0))),
  );
  const address = yield* HttpServer.addressFormattedWith((url) => Effect.succeed(url)).pipe(
    Effect.provideContext(context),
  );
  return { address, tried };
});
const GIT = "GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ASKPASS= SSH_ASKPASS= LC_ALL=C git";

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("a command that asks", (it) => {
  it.effect("is noticed where Git wants a login, and goes on with what the person types, which no agent reads", () =>
    Effect.gen(function* () {
      const { address, tried } = yield* gitHost;
      const here = yield* localHere;
      // Its standard error is a pipe, so the terminal has only the question.
      const command = `cd ${here.cwd}; ${GIT} clone ${address}/acme/app.git app 2>&1 | cat; echo over`;
      const one = yield* watching(yield* agentHere(), here, command);
      const atName = yield* one.asked;
      yield* one.types("ghp_mine\r");
      yield* one.printed("Password for");
      const atPassword = yield* one.asked;
      yield* one.types("s3cret\r");
      const end = yield* Fiber.join(one.running);
      expect(atName).toMatchObject({ isInteractive: true, question: { loginAt: address } });
      expect(atName?.printed).toMatch(/Username for 'http:\/\/127\.0\.0\.1:\d+':$/);
      expect(atPassword?.question).toEqual({ loginAt: address });
      expect(tried).toContain("ghp_mine:s3cret");
      expect(end.text).toContain("over");
      expect(JSON.stringify([one.told, end])).not.toMatch(/ghp_mine|s3cret/);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "ssh, of a host that it does not know",
      "Are you sure you want to continue connecting (yes/no/[fingerprint])? ",
      "",
    ],
    ["ssh, for a passphrase", "Enter passphrase for key '/home/mira/.ssh/id_ed25519': ", "s"],
    ["sudo", "[sudo] password for mira: ", "s"],
    ["a program that nobody knows, but hides what is typed", "Vault code> ", "s"],
  ] as const)("is noticed for %s", ([, question, how]) =>
    Effect.gen(function* () {
      const command = `printf '%s' "${question}"; read -r${how} word </dev/tty; echo; echo "went on"`;
      const one = yield* watching(yield* agentHere(), yield* localHere, command);
      const asked = yield* one.asked;
      yield* one.types("yes\r");
      const end = yield* Fiber.join(one.running);
      expect(asked).toMatchObject({ isInteractive: true, printed: question.trimEnd(), question: {} });
      expect(end).toMatchObject({ isError: false, text: expect.stringContaining("went on") });
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["a build whose last line has no end", "printf 'linking: '"],
    ["a progress bar", "printf '10%%\\r55%% [=====>    ] '"],
    ["a sleep", "echo so far"],
    ["one that asked and has gone on", "printf \"Username for 'https://known.example': \"; echo; printf 'cloning '"],
  ] as const)("is not seen in %s, of which only a long silence is told", ([, prints]) =>
    Effect.gen(function* () {
      const one = yield* watching(yield* agentHere(), yield* localHere, `${prints}; sleep 600`);
      yield* one.printed(prints.includes("so far") ? "so far" : " ");
      yield* one.pass("9 minutes");
      const early = [...one.told];
      yield* Effect.andThen(
        one.pass("1 minute"),
        Effect.sync(() => one.told.length),
      ).pipe(waitUntil("a long silence", (count) => count > 0));
      expect(early).toEqual([]);
      expect(one.told[0]).toMatchObject({ isInteractive: false });
      expect(one.told[0]?.question).toBeUndefined();
    }).pipe(Effect.scoped),
  );
});

layer(TerminalsPlace, { excludeTestServices: true, timeout: "1 minute" })("a question over a restart", (it) => {
  it.effect("still stands with the next server, and is answered there", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const command = "echo first; printf '[sudo] password for mira: '; read -rs word </dev/tty; echo; echo went on";
      const how = { callId: "asks", isLeft: true };
      const { here, thread } = yield* Effect.gen(function* () {
        const local = yield* localIn(cwd);
        const agent = yield* agentHere();
        const one = yield* watching(agent, local, command, how);
        yield* one.asked;
        return { here: local, thread: agent.thread };
      }).pipe(inTerminals);
      const { asked, end } = yield* Effect.gen(function* () {
        const one = yield* watching(yield* agentHere(thread), here, command, how);
        const again = yield* one.asked;
        yield* one.types("s3cret\r");
        return { asked: again, end: yield* Fiber.join(one.running) };
      }).pipe(inTerminals);
      expect(asked?.printed).toBe("first\n[sudo] password for mira:");
      expect(end.text).toBe("first\n[sudo] password for mira: \nwent on");
    }),
  );
});
