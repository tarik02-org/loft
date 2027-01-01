import { commandIn, ShellChoice } from "@loft/domain/CommandShell";
import { factsOf } from "@loft/domain/ToolFacts";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { Keep } from "../files/keeping.ts";
import { NOTHING_GIVEN } from "../credentials/given.ts";
import { CommandEnd, commandAnswer } from "../scripts/commandAnswer.ts";
import { useAt, withoutAsking } from "../terminals/gitLogins.ts";
import type { UsesByHost } from "../terminals/gitLogins.ts";
import { endKept } from "./endKept.ts";
import type { Place } from "./Places.ts";
import type { makeThreadCredentials } from "./threadCredentials.ts";

/** The notice before a long answer has no style of its own. */
function colorsOf({ sgr }: Pick<CommandEnd, "sgr">, whole: string, kept: string) {
  if (!sgr || whole === kept) {
    return {};
  }
  const prefix = kept.indexOf("\n") + 1;
  return { sgr: sgr.map(([at, code]) => [Math.max(prefix, at - whole.length + kept.length), code] as const) };
}

/** How many commands of a thread may run at the same time. */
export const commandSlots = Semaphore.make(16);

/** That its agent goes on at once. In a script, it is the script that goes on beside the agent. */
export const isBackgroundCommand = Schema.is(Schema.Struct({ background: Schema.Literal(true) }));

interface BashOptions extends Pick<Effect.Success<ReturnType<typeof makeThreadCredentials>>, "commitsFor" | "give"> {
  /** The place that a call names. */
  readonly placeOf: (at: string | undefined) => Effect.Effect<Place, Tool.ToolFailure>;
  /** Keeps what is too much to be shown. */
  readonly keep: Keep;
  readonly slots?: Semaphore.Semaphore;
  /** What the agent has in the place of logins for Git. */
  readonly insteadOfLogin: Effect.Effect<UsesByHost>;
}

/** The commands of one thread's agent. */
export const makeBashTool = Effect.fn("makeBashTool")(function* ({
  slots,
  placeOf,
  keep,
  give,
  commitsFor,
  insteadOfLogin,
}: BashOptions) {
  const commands = slots ?? (yield* commandSlots);
  /** With what the agent can do in place of an answer. */
  const advised = Effect.fnUntraced(function* (silence: Tool.Silence) {
    const { question } = silence;
    const instead = question?.loginAt === undefined ? undefined : useAt(yield* insteadOfLogin, question.loginAt);
    return instead === undefined ? silence : { ...silence, question: { ...question, instead } };
  });
  return Tool.own({
    name: "bash",
    description:
      "Run a bash command, each in a new shell. In an environment it runs in a terminal that the person sees, where they can type a password that `sudo`, `ssh` or `git` asks for; its standard input is empty otherwise. What does not end by itself, such as a server, is run with `background: true`. `workspace` has the usual text tools, jq, sqlite3 and python3, but no network, git or other programs.",
    input: Schema.Struct({
      at: Schema.optionalKey(Schema.String),
      command: Schema.String,
      cwd: Schema.optionalKey(
        Schema.NonEmptyString.annotate({
          description:
            "A full path, or one from `~/`. Without it, the main folder of the work there, or the home folder",
        }),
      ),
      shell: Schema.optionalKey(
        ShellChoice.annotate({
          description:
            "Another one than Bash, for a command that is written for it: `zsh`, `pwsh`, or its full path. `cmd` runs it as a batch file",
        }),
      ),
      description: Schema.optionalKey(
        Schema.String.annotate({
          description: "What it does, in 3 to 8 words: the person sees that instead of the command",
        }),
      ),
      timeout: Schema.optionalKey(
        Schema.Finite.annotate({
          description: "In seconds. Without it there is none in an environment, and 120 in `workspace`",
        }),
      ),
      interactive: Schema.optionalKey(
        Schema.Boolean.annotate({
          description:
            "In an environment: it reads what is typed, such as an installer or a REPL. With `background: true` you type yourself, with `type_in_terminal`; the person can, too",
        }),
      ),
      background: Schema.optionalKey(
        Schema.Boolean.annotate({
          description:
            "Whether you go on at once, and are told of its end in a message. In a script it is all of the script that goes on so",
        }),
      ),
      silent: Schema.optionalKey(
        Schema.Boolean.annotate({
          description:
            "If true, you are not told when it prints nothing for long. A silent background server lets an idle sandbox sleep even behind a portal. Without `silent`, it keeps the sandbox awake up to the command limit",
        }),
      ),
      credentials: Schema.optionalKey(
        Schema.Record(Schema.String, Schema.String).annotate({
          description:
            'Environment variables to fill with credentials: {"GITHUB_TOKEN": "loft/github-token"}. `list_credentials` says how each kind is used',
        }),
      ),
    }),
    output: CommandEnd,
    // Its terminal outlives the server, so the call goes on with it. In a project it is not run a second time.
    resumable: true,
    leavable: true,
    inBackground: isBackgroundCommand,
    run: Effect.fnUntraced(function* (
      { at, command, cwd, shell, timeout, interactive = false, background = false, silent = false, credentials = {} },
      call,
    ) {
      if (command.includes("\0")) {
        return yield* Tool.failed(
          String.raw`A command cannot have a zero byte in it. Write \0 or \x00, as the program takes it.`,
        );
      }
      const place = yield* placeOf(at);
      // One that goes on after a restart has what it was given, whatever the rules say by now.
      const isBegun = yield* place.begun(call.callId);
      const asked =
        Object.keys(credentials).length === 0 || isBegun
          ? NOTHING_GIVEN
          : yield* give(call.callId, credentials, {
              detail: `At ${place.name}${cwd === undefined ? "" : `, in ${cwd}`}: ${commandIn(command, shell)}`,
              place,
            });
      const commits =
        isBegun || !place.gives.includes("environment")
          ? undefined
          : withoutAsking(yield* insteadOfLogin, yield* commitsFor(call.callId, place));
      const given = commits === undefined ? asked : { ...asked, commits };
      // A script can ask for hundreds at once, and each is a terminal.
      const silences = yield* Tool.CallSilences;
      const end = yield* Semaphore.withPermits(
        commands,
        1,
      )(
        place.run(
          {
            command,
            cwd,
            shell,
            timeoutSeconds: timeout,
            isInteractive: interactive,
            isStand: background && silent,
            given,
          },
          call,
        ),
      ).pipe(
        Effect.provideService(
          Tool.CallSilences,
          (silence) => (quiet) =>
            silent && !silence.isInteractive
              ? quiet
              : Effect.flatMap(advised(silence), (known) => silences(known)(quiet)),
        ),
        Effect.catchTag("ToolFailure", (failure) =>
          Effect.flatMap(endKept(failure.message, call, keep), (message) =>
            Effect.fail(
              new Tool.ToolFailure({ message, ...factsOf(failure), ...colorsOf(failure, failure.message, message) }),
            ),
          ),
        ),
      );
      const output = yield* endKept(end.output, call, keep);
      return yield* commandAnswer({ ...end, output, ...colorsOf(end, end.output, output) }, call);
    }),
  });
});
