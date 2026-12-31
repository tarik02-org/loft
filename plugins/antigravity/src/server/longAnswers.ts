import * as Tool from "@loft/engine/Tool";
import { clip, clipEnd } from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * In bytes: Antigravity cuts 10,240 of them itself, and puts the rest into a file on its host, which no agent of Loft can
 * read. So Loft cuts before that, and hands out the rest by a tool.
 */
const LONGEST = 10_000;
/** What a note may take of that. */
const NOTE = 400;
/** So many answers are kept for that, for as long as the session is open. */
const MOST = 20;

const encoder = new TextEncoder();
const sizeOf = (text: string): number => encoder.encode(text).length;

/** As much of a text as goes into so many bytes, from its beginning or its end. */
const within = (take: (text: string, longest: number) => string, text: string, room: number): string => {
  let shown = take(text, room);
  while (sizeOf(shown) > room) {
    shown = take(text, Math.floor((shown.length * room) / sizeOf(shown)));
  }
  return shown;
};

const REST = "read_rest";

/** The answers of tools in one session that are longer than what the program lets through. */
export const makeLongAnswers = () => {
  const answers = new Map<number, string>();
  let count = 0;
  return {
    /** An answer as the model gets it: how it began and how it ended, where it is too long. */
    fitting: (text: string): string => {
      if (sizeOf(text) <= LONGEST) {
        return text;
      }
      count += 1;
      answers.set(count, text);
      answers.delete(count - MOST);
      const half = (LONGEST - NOTE) / 2;
      const [start, end] = [within(clip, text, half), within(clipEnd, text, half)];
      const left = text.length - start.length - end.length;
      return `${start}\n\n[${left} characters are left out here. ${REST} has them, with answer ${count} from ${start.length} on.]\n\n${end}`;
    },
    tool: Tool.make({
      name: REST,
      description:
        "Gives what was left out of a long answer of another tool, piece by piece. The answer says its number and where to go on.",
      input: Schema.Struct({
        answer: Schema.Int.annotate({ description: "The number of the answer" }),
        from: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ description: "The first character" }),
      }),
      readOnly: true,
      run: ({ answer, from }) => {
        const text = answers.get(answer);
        if (text === undefined) {
          return Effect.fail(
            new Tool.ToolFailure({ message: "That answer is not kept any more. Ask the tool again." }),
          );
        }
        const piece = within(clip, text.slice(from), LONGEST - NOTE);
        const next = from + piece.length;
        return Effect.succeed(
          next < text.length
            ? `${piece}\n\n[${text.length - next} more characters: go on from ${next}.]`
            : piece === ""
              ? "(nothing more)"
              : piece,
        );
      },
    }),
  };
};
