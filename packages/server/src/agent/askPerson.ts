import type { Attachment } from "@loft/domain/Attachment";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import { answererOf, saysSomething } from "@loft/domain/Request";
import type { Answer, Ask, Ending, Question } from "@loft/domain/Request";
import { inLine } from "@loft/domain/setOff";
import { QuestionLayout } from "@loft/domain/Theme";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Iso from "@loft/utils/Iso";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Requests } from "../access/Requests.ts";
import type { Images } from "../environments/fileTools.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { Attachments } from "../files/Attachments.ts";
import { alongOf } from "../threads/Forwards.ts";
import type { Asker } from "../threads/readable.ts";
import { Forward, makeHandingOn } from "./handingOn.ts";
import { shownImages } from "../files/shownImages.ts";
import { renderAttached } from "../history/render/attachments.ts";
import { renderCredentials } from "../history/render/credentials.ts";
import { imageNumbers, speaksOf } from "../history/render/spokenOf.ts";

const MOST_QUESTIONS = 20;
/** With "Something else" there is a number key for each. */
const MOST_CHOICES = 8;

const Input = Schema.Struct({
  questions: Schema.Array(
    Schema.Struct({
      name: Schema.NonEmptyString.annotate({ description: "In a word or two" }),
      question: Schema.NonEmptyString.annotate({
        description:
          "Markdown. The first paragraph is the question itself, in one short sentence. What explains it, if anything, comes after an empty line, and may be folded",
      }),
      choices: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            label: Schema.NonEmptyString,
            means: Schema.optionalKey(Schema.String.annotate({ description: "What comes of it, in a sentence" })),
            recommended: Schema.optionalKey(Schema.Boolean.annotate({ description: "The one that you would take" })),
          }),
        ).annotate({
          description: `Up to ${MOST_CHOICES}. The person can always say something else, so do not add that`,
        }),
      ),
      several: Schema.optionalKey(Schema.Boolean.annotate({ description: "More than one can be chosen" })),
      forward: Forward,
    }),
  ).annotate({ description: `One to ${MOST_QUESTIONS}` }),
  layout: Schema.optionalKey(
    QuestionLayout.annotate({
      description:
        "`list` shows all below each other, `tabs` one at a time. Leave it out unless it matters: the person has chosen one",
    }),
  ),
  wait: Schema.optionalKey(Schema.Boolean),
  otherwise: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "As the person reads it. Needed with `wait: false`",
    }),
  ),
  until: Schema.optionalKey(
    Schema.String.annotate({
      description: "Such as 2026-01-31T12:00:00Z",
    }),
  ),
});
const isUnawaited = Schema.is(Schema.Struct({ wait: Schema.Literal(false) }));
const decodeInput = Schema.decodeUnknownOption(Input);

/** Whether a call asks something that its agent goes on without, and so may never need. */
export const isAside = ({ name, input }: { readonly name: string; readonly input: unknown }): boolean =>
  name === ASK_TOOL && isUnawaited(input);

const problemWith = ({ questions, wait = true, otherwise, until }: typeof Input.Type): string | undefined => {
  if (questions.length === 0 || questions.length > MOST_QUESTIONS) {
    return `Ask one to ${MOST_QUESTIONS} questions at a time.`;
  }
  if (new Set(questions.map(({ name }) => name)).size < questions.length) {
    return "Two of the questions have the same name.";
  }
  for (const { name, choices = [] } of questions) {
    if (choices.length === 1 || choices.length > MOST_CHOICES) {
      return `“${name}” needs two to ${MOST_CHOICES} choices, or none.`;
    }
    if (new Set(choices.map(({ label }) => label)).size < choices.length) {
      return `“${name}” has two choices with the same label.`;
    }
    if (choices.filter(({ recommended }) => recommended === true).length > 1) {
      return `“${name}” has more than one choice that you would take.`;
    }
  }
  if (until !== undefined && Option.isNone(DateTime.make(until))) {
    return "`until` is not a time, such as 2026-01-31T12:00:00Z.";
  }
  return !wait && otherwise === undefined ? "Say in `otherwise` what you do without an answer." : undefined;
};

const questionOf = ({
  name,
  question,
  choices = [],
  several = false,
}: (typeof Input.Type)["questions"][number]): Question => ({
  name,
  question,
  several: several && choices.length > 0,
  choices: choices.map(({ label, means, recommended = false }) => ({
    label,
    ...(means === undefined ? {} : { means }),
    ...(recommended ? { isPreferred: true } : {}),
  })),
});

/** Names and choices are the words of whoever asked, and stand among those of the person. */
const quoted = (texts: ReadonlyArray<string>) => texts.map(inLine).join(", ");

interface Asked {
  readonly questions: ReadonlyArray<Question>;
  readonly isAwaited: boolean;
  readonly otherwise: string | undefined;
  readonly until: number | undefined;
}

/** Whose word it is, with those that they wrote themselves. */
const by = ({ access }: Pick<Answer, "access">, words: ReadonlyArray<string>) =>
  access === undefined ? { byPerson: words } : { byAccess: access };

/** What the agent hears, and which words of it a person wrote. */
const outputOf = (
  { questions, isAwaited, otherwise, until }: Asked,
  ending: Ending,
  filesOf: (files: ReadonlyArray<Attachment>, isNumbered: boolean) => string,
): Tool.ToolOutput => {
  const goOn =
    otherwise === undefined ? "Decide it yourself, and say what you took." : `Go on as you said: ${otherwise}`;
  switch (ending._tag) {
    case "Said": {
      const { said, attachments = [], credentials = [] } = ending;
      const { isAny, numbered } = speaksOf(
        said.map(({ words = "" }) => words),
        { attachments },
      );
      const lines = questions.map(({ name }, index) => {
        const one = said[index];
        const { chosen = [], words = "" } = one ?? {};
        return one === undefined || !saysSomething(one)
          ? `${inLine(name)}: only the files below`
          : `${inLine(name)}: ${[
              ...(chosen.length === 0 ? [] : [`chose ${quoted(chosen)}`]),
              ...(words.trim() === "" ? [] : [`${chosen.length === 0 ? "" : "and "}wrote: ${numbered(words)}`]),
            ].join(", ")}`;
      });
      return {
        text: [
          `${answererOf(ending)} answered.`,
          ...lines,
          ...(attachments.length === 0 ? [] : [filesOf(attachments, isAny)]),
          ...(credentials.length === 0 ? [] : [renderCredentials(credentials)]),
        ].join("\n\n"),
        ...by(
          ending,
          said.flatMap(({ words = "" }) => (words.trim() === "" ? [] : [numbered(words)])),
        ),
      };
    }
    case "Declined":
      return ending.note === undefined
        ? {
            text: `${answererOf(ending)} does not want to answer. Do not ask it again: go on without it, or say in your answer what you could not do.`,
            ...by(ending, []),
          }
        : {
            text: `${answererOf(ending)} does not answer the question, and says what to do instead:\n\n${ending.note}`,
            ...by(ending, [ending.note]),
          };
    case "Withdrawn":
      return {
        text:
          ending.by === "time"
            ? `Nobody answered${until === undefined ? "" : ` until ${Iso.of(until)}`}. ${goOn}`
            : `It ended without an answer, as it was stopped or the person is done with this for now. ${goOn}`,
        ...(isAwaited ? {} : { isQuiet: true }),
      };
    // The others are answers to other kinds of requests.
    case "YouDecide":
    case "Approved":
    case "Filled":
    case "Visited":
    case "Given":
    case "Changed":
    case "Outdated":
      return {
        text: `${answererOf(ending)} leaves this to you. ${otherwise === undefined ? "Decide it" : "Take what you think best"}, and say what you took.`,
        ...by(ending, []),
      };
  }
};

/** Lets an agent ask the person who it works for. */
export const makeAskPerson = Effect.fn("makeAskPerson")(function* (
  { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
  imageProcessor: Images,
) {
  const attachments = yield* Attachments;
  const handing = yield* makeHandingOn({ id: threadId, projectId });
  const requests = yield* Requests;

  /** Files are read from the workspace by who needs them later. An image is also shown at once, as with a message. */
  const imagesOf = (files: ReadonlyArray<Attachment>) =>
    Effect.map(shownImages(attachments, imageProcessor, files), ({ images, undecodable }) => ({
      numbers: imageNumbers(images),
      undecodable,
      images: images.map(({ mimeType, bytes }) => ({ mimeType, bytes, isInText: true as const })),
    }));

  const told = Effect.fnUntraced(function* (asked: Asked, ending: Ending) {
    const files = ending._tag === "Said" ? (ending.attachments ?? []) : [];
    const paths = files.length === 0 ? new Map<string, string>() : pathsOf(yield* attachments.list(projectId));
    const { images, numbers, undecodable } = yield* imagesOf(files);
    const output = outputOf(asked, ending, (all, isNumbered) =>
      renderAttached(
        all.map((file) => Object.assign({}, file, { path: paths.get(file.id) ?? file.name })),
        { ...(isNumbered ? { images: numbers } : {}), undecodable },
      ),
    );
    return images.length === 0 ? output : { ...output, images };
  });

  /** The questions with what stands above them: all of that is looked for before anything of it is kept. */
  const standing = Effect.fnUntraced(function* (given: (typeof Input.Type)["questions"], call: Asker) {
    // The person has the questions since before a restart, as they were then.
    const isAsked = (yield* requests.ofThread(threadId)).some(({ callId }) => callId === call.callId);
    if (isAsked) {
      return given.map(questionOf);
    }
    yield* Effect.forEach(given, (one) => handing.look(one, call), { discard: true });
    return yield* Effect.forEach(
      given,
      Effect.fnUntraced(function* (one) {
        const handed = yield* handing.take(one, call);
        yield* handing.keep(handed);
        return { ...questionOf(one), ...alongOf(handed) };
      }),
    );
  });

  return Tool.own({
    name: ASK_TOOL,
    description: [
      "Ask the person what only they can know or decide, all in one call. What you can look up or try out, or what has one sensible answer, you decide, and say what you took.",
      "You wait for the answer, which may take days. With `wait: false` you go on at once as you say in `otherwise`, which can still be changed when it comes; stop one that has settled itself with `left_call`.",
      "An answer gives no leave: what needs that asks for it itself. For a secret, `ask_for_credential`.",
    ].join("\n"),
    input: Input,
    // It finds its questions by the call, and asks none twice.
    resumable: true,
    leavable: true,
    // What is wrong with a call is told at once.
    inBackground: (input) =>
      isUnawaited(input) && Option.exists(decodeInput(input), (one) => problemWith(one) === undefined),
    run: Effect.fnUntraced(function* (input, { callId }) {
      const problem = problemWith(input);
      if (problem !== undefined) {
        return yield* Tool.failed(problem);
      }
      const { wait: isAwaited = true, otherwise, layout } = input;
      const until =
        input.until === undefined
          ? undefined
          : Option.getOrUndefined(Option.map(DateTime.make(input.until), DateTime.toEpochMillis));
      const questions = yield* standing(input.questions, { threadId, callId });
      const asked: Asked = { questions, isAwaited, otherwise, until };
      const ask: Ask = {
        _tag: "Questions",
        questions: asked.questions,
        isAwaited,
        ...(layout === undefined ? {} : { layout }),
        ...(otherwise === undefined ? {} : { otherwise }),
        ...(until === undefined ? {} : { until }),
      };
      const place = { threadId, callId, key: "questions" };
      const resumes = yield* Tool.CallResumes;
      const stop = yield* Tool.CallStop;
      const ending = yield* requests.askQuestions({ ...place, ask }).pipe(
        // The person may have answered just as the call was stopped, and was told that this counts.
        Effect.onInterrupt(() =>
          resumes()
            ? Effect.void
            : Effect.gen(function* () {
                const given = yield* requests.answered(place);
                if (given !== null) {
                  stop.cameTo(yield* told(asked, given));
                }
              }),
        ),
      );
      return yield* told(asked, ending);
    }),
  });
});
