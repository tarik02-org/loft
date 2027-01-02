import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { NotFound } from "@loft/domain/error";
import type { Terminal } from "@loft/domain/Terminal";
import type { ThreadId } from "@loft/domain/Thread";
import { isKey, KEYS, TypedStep, typedWords } from "@loft/domain/TypedStep";
import * as Tool from "@loft/engine/Tool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { makeDriving } from "../terminals/driving.ts";
import type { Driven, Seen } from "../terminals/driving.ts";
import { screenWithoutLogins } from "../terminals/terminalQuestions.ts";
import { makeScreens } from "../terminals/terminalScreen.ts";
import { Terminals } from "../terminals/Terminals.ts";
import { nameOfLeft } from "../threads/outcomes.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { numberOf } from "./heldCall.ts";
import { Places } from "./Places.ts";
import { makeWorkspaceCommands } from "./workspaceCommands.ts";

/** In characters, of a command in a list. */
const LONGEST_COMMAND = 200;
const [USUAL_WAIT, LONGEST_WAIT] = [10, 120];
/** A script that has just called `bash` may look at once. */
const LOOK_AGAIN = { schedule: Schedule.spaced("100 millis"), times: 30 };

const which = Schema.optionalKey(
  Schema.String.annotate({
    description: "`call-1` as you were told, or the command as you gave it. Not needed while only one command runs",
  }),
);

const Screen = Schema.Struct({
  screen: Schema.String,
  columns: Schema.Int,
  rows: Schema.Int,
  cursor: Schema.NullOr(Schema.Struct({ row: Schema.Int, column: Schema.Int })).annotate({
    description: "From 1; null while it is hidden",
  }),
  isAlternate: Schema.Boolean.annotate({ description: "Whether a program has the whole screen, such as an editor" }),
  isStill: Schema.Boolean.annotate({ description: "Whether it had printed nothing for a moment" }),
  ended: Schema.optionalKey(
    Schema.Struct({ exitCode: Schema.NullOr(Schema.Int) }).annotate({ description: "Set once the command has ended" }),
  ),
});

const answerOf = ({ text: drawn, cols, rows, cursor, isAlternate, isStill, ended }: Seen) => {
  const text = screenWithoutLogins(drawn, cols);
  const about = [
    `${cols} × ${rows}`,
    cursor === null ? "the cursor is hidden" : `the cursor is at row ${cursor.row}, column ${cursor.column}`,
    ...(isAlternate ? ["a program has the whole screen"] : []),
    ...(isStill ? [] : ["it still prints"]),
    ...(ended === undefined
      ? []
      : [ended.exitCode === null ? "the command was ended" : `the command has ended with exit code ${ended.exitCode}`]),
  ].join(", ");
  return {
    value: {
      screen: text,
      columns: cols,
      rows,
      cursor,
      isAlternate,
      isStill,
      ...(ended === undefined ? {} : { ended: { exitCode: ended.exitCode } }),
    },
    text: `[${about}]\n${text === "" ? "(nothing on it)" : text}`,
  };
};

const failureOf = (error: NotFound | EnvironmentUnavailable) =>
  error._tag === "NotFound" ? Tool.failed("The terminal was removed") : Tool.toFailure(error);

/** With which an agent sees the terminals of its own commands, and types into them. */
export const makeTerminalTools = Effect.fn("makeTerminalTools")(function* (threadId: ThreadId) {
  const terminals = yield* Terminals;
  const going = yield* GoingCalls;
  const catalog = yield* Catalog;
  const access = yield* Access;
  const { named } = yield* Places;
  const typings = yield* makeWorkspaceCommands();
  const { see, type } = makeDriving(yield* makeScreens());

  /** Those that run, and which of them may be meant. */
  const running = Effect.fnUntraced(function* (terminal: string | undefined) {
    const all = (yield* terminals.commands({ id: threadId })).filter(({ state }) => state === "running");
    const left = going.of(threadId).find((held) => {
      const n = numberOf(held);
      return n !== undefined && nameOfLeft(n) === terminal;
    });
    const found = all.filter(
      ({ callId, title }) =>
        terminal === undefined ||
        title === terminal ||
        // Also what a script has called.
        (left !== undefined && (callId === left.callId || callId?.startsWith(`${left.callId}/`) === true)),
    );
    return { all, found };
  });
  const meant = Effect.fnUntraced(function* (terminal: string | undefined) {
    const { all, found } = yield* running(terminal).pipe(
      Effect.repeat({ ...LOOK_AGAIN, until: (now) => now.found.length > 0 }),
    );
    const [one] = found;
    if (one !== undefined && found.length === 1) {
      return one;
    }
    const list = (found.length > 1 ? found : all).map(({ title }) => `- ${Excerpt.start(title, LONGEST_COMMAND)}`);
    return yield* Tool.failed(
      list.length === 0
        ? "None of your commands runs in an environment now. Start one with `bash`, with `interactive: true` and `background: true`."
        : `${found.length > 1 ? "Several of your commands are meant" : "No command of yours that runs is meant"}. Say in \`terminal\` which one. There are:\n${list.join("\n")}`,
    );
  });

  const driven = Effect.fnUntraced(function* ({ id }: Terminal) {
    const one: Driven<NotFound | EnvironmentUnavailable> = {
      ...(yield* terminals.size(id)),
      output: terminals.watch(id),
      write: (data) => terminals.type(id, data),
      hidesInput: terminals.hidesInput(id),
    };
    return one;
  });
  return [
    Tool.own({
      name: "see_terminal",
      description:
        "See the screen of a command of yours that runs in an environment, as the person does. What is drawn inverse, such as the chosen row of a menu, stands in ⟦ ⟧.",
      input: Schema.Struct({ terminal: which }),
      output: Screen,
      resumable: true,
      readOnly: true,
      run: Effect.fnUntraced(function* ({ terminal }) {
        const one = yield* meant(terminal);
        return answerOf(
          yield* Effect.catchTag(see(yield* driven(one)), ["NotFound", "EnvironmentUnavailable"], failureOf),
        );
      }),
    }),
    Tool.own({
      name: "type_in_terminal",
      description:
        "Type into a command of yours that runs in an environment, and see its screen once that is still. Never type a password or a code: the person does that in the same terminal, so tell them.",
      input: Schema.Struct({
        terminal: which,
        steps: Schema.NonEmptyArray(TypedStep).annotate({
          description: `In order, each a text, a key, or a text and then a key: [{"text":"y","key":"Enter"}]. Keys: ${KEYS.join(", ")}, and Ctrl+A to Ctrl+Z`,
        }),
        wait: Schema.optionalKey(
          Schema.Finite.annotate({
            description: `In seconds, for how long at most until it is still. Without it ${USUAL_WAIT}`,
          }),
        ),
      }),
      output: Screen,
      resumable: true,
      run: Effect.fnUntraced(function* ({ terminal, steps, wait = USUAL_WAIT }, { callId }) {
        const stranger = steps.find(({ key }) => key !== undefined && !isKey(key));
        if (stranger !== undefined) {
          return yield* Tool.failed(
            `There is no key ${stranger.key}. There are: ${KEYS.join(", ")}, and Ctrl+A to Ctrl+Z. A character is typed as \`text\`.`,
          );
        }
        const one = yield* meant(terminal);
        const environment = yield* Effect.catchTag(catalog.environment(one.environmentId), "NotFound", Tool.toFailure);
        const place = yield* named(threadId, environment.name);
        yield* place.canBeUsed;
        const { inSandbox = false } = yield* access.check(
          { threadId, callId },
          {
            kind: "command.type",
            target: place.name,
            detail: one.title,
            about: `Types: ${typedWords(steps)}`,
            place: { isWholeComputer: place.isWholeComputer },
            during:
              one.callId === null
                ? undefined
                : { callId: one.callId, about: "Whatever it types there, for as long as this runs" },
          },
        );
        if (inSandbox) {
          return yield* Tool.refused(
            "The level here has commands run in a sandbox alone, so nothing can be typed into one. Do not try another way around it.",
          );
        }
        yield* yield* Tool.CallNeedsEnd;
        if (!(yield* typings.begin(threadId, callId))) {
          return yield* Tool.failed(
            "The server stopped while this typed. Some of it may have arrived: look with `see_terminal` before you type it again.",
          );
        }
        const within = Duration.seconds(Math.min(LONGEST_WAIT, Math.max(0, wait)));
        const came = yield* Effect.catchTag(
          type(yield* driven(one), steps, within),
          ["NotFound", "EnvironmentUnavailable"],
          failureOf,
        );
        if (came._tag === "Stopped") {
          return yield* Tool.refused(
            `${came.typed.length === 0 ? "Nothing was typed" : `Only this was typed: ${typedWords(came.typed)}. The rest was not`}: the terminal does not show what is typed now, as where a password is asked for. That is for the person alone, who can type it there: tell them what asks for it, and go on once it is done.`,
          );
        }
        return came.isTyped || came.ended !== undefined
          ? answerOf(came)
          : yield* Tool.failed(`Not all of it was typed, as ${place.name} does not answer now.`);
      }),
    }),
  ];
});
