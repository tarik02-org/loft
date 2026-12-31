import { pluginCallOf } from "@loft/client/timeline/pluginCalls";
import type { TimelineInput } from "@loft/client/timeline/row";
import { CallId } from "@loft/domain/CallId";
import { RequestId } from "@loft/domain/Request";
import type { Request, Said } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import type * as Schema from "effect/Schema";

// The conversation in the picture of the settings.

/** Where its turn is: that says most of what was chosen last. */
export type Moment = "writing" | "done" | "asking" | "answered";

/** With when the turn began, as that says how long it takes. */
export interface Scene {
  readonly moment: Moment;
  readonly since: number;
}
export const sceneOf = (moment: Moment): Scene => ({ moment, since: Date.now() - SECONDS[moment] * 1000 });

export const PICTURED = ThreadId.make("picture");
const SECONDS: Readonly<Record<Moment, number>> = { writing: 48, done: 51, asking: 20, answered: 51 };
const THOUGHT =
  "The plan reads the whole table for one customer. An index on customer_id and issued_at would leave 50 rows to read, already in order.";
const ANSWER = [
  "There was no index on the customer, so each request read all 812,440 rows. With one it takes **11 ms** instead of 9.2 s.",
  "The tests pass, and the pull request is open. It goes out with the next release.",
  "The list of credit notes has the same gap. I left it as it is.",
].join("\n\n");
/** Each with the room before it. */
const WORDS = ANSWER.match(/\s*\S+/g) ?? [];
/** So many are there while nothing moves. */
export const SOME = 28;
export const ALL = WORDS.length;

const call = (name: string, args: Schema.JsonObject): Thread.ToolCall => ({
  callId: CallId.make(`${name} ${JSON.stringify(args)}`),
  name,
  arguments: args,
});
const says = (more: Partial<Thread.AssistantItem>): Thread.AssistantItem => ({
  _tag: "Assistant",
  text: "",
  thinking: "",
  toolCalls: [],
  error: null,
  ...more,
});
/** With what they came to. */
const did = (
  toolCalls: ReadonlyArray<Thread.ToolCall>,
  more?: Partial<Thread.AssistantItem>,
): ReadonlyArray<Thread.ItemContent> => [
  says({ ...more, toolCalls }),
  ...toolCalls.map(({ callId, name }) => ({
    _tag: "ToolResult" as const,
    callId,
    name,
    text: "Done.",
    isError: false,
  })),
];
/** Tools of plugins, which may be off: then these would only be the names of tools. */
const ofPlugins = (...calls: ReadonlyArray<Thread.ToolCall>) =>
  calls.filter(({ name }) => pluginCallOf(name) !== undefined);

/** Something of each kind that there is a choice for. */
const looked = (): ReadonlyArray<Thread.ItemContent> => [
  { _tag: "User", text: "Why is the invoice list slow?" },
  ...did([
    call("bash", { command: "psql -f explain.sql", description: "Explain the query" }),
    call("read", { path: "internal/invoices/list.go" }),
    ...ofPlugins(call("aperture__screenshot", {})),
  ]),
];
const changed = (): ReadonlyArray<Thread.ItemContent> => [
  ...did(
    [
      call("start_thread", { title: "Look at the other lists", task: "" }),
      call("write", {
        path: "migrations/0144_invoices_by_customer.sql",
        content: "CREATE INDEX invoices_by_customer\n  ON invoices (customer_id, issued_at);\n",
      }),
    ],
    { thinking: THOUGHT, text: "It reads the whole table each time. I add an index." },
  ),
  ...did([
    call("bash", { command: "go test ./...", description: "Run the tests" }),
    call("tell_thread", { thread: "lists", message: "The index is there now." }),
    ...ofPlugins(
      call("repos__push", { branch: "invoices-index" }),
      call("pulls__open", { title: "An index for invoices" }),
    ),
    call("equip", { what: "the environment staging" }),
  ]),
];

const ASKS = call("ask_person", {});
const SAID: ReadonlyArray<Said> = [{ chosen: ["At night"] }, { chosen: [], words: "Keep them, but not in the list." }];
const requestAt = (createdAt: number, isAnswered: boolean): Request => ({
  id: RequestId.make("picture"),
  threadId: PICTURED,
  callId: ASKS.callId,
  ask: {
    _tag: "Questions",
    questions: [
      {
        name: "Index",
        question: "When do I add the index?",
        choices: [{ label: "Now" }, { label: "At night" }],
        several: false,
      },
      {
        name: "Old invoices",
        question: "What becomes of invoices from before 2015?",
        choices: [{ label: "Keep them" }, { label: "Archive them" }],
        several: false,
      },
    ],
    isAwaited: true,
  },
  answer: isAnswered ? { _tag: "Said", said: SAID } : null,
  createdAt,
});

/** The turn, of whose answer so many words are there, and what goes on in it. */
export function turnAt(moment: Moment, words: number, since: number): Omit<TimelineInput, "expanded" | "look"> {
  const hasAnswer = moment !== "asking" && (moment !== "writing" || words >= ALL);
  const answer = hasAnswer ? [says({ text: ANSWER })] : [];
  const contents =
    moment === "asking"
      ? [...looked(), says({ toolCalls: [ASKS] })]
      : moment === "answered"
        ? [...looked(), ...did([ASKS]), ...changed(), ...answer]
        : [...looked(), ...changed(), ...answer];
  const running = !hasAnswer;
  const turn: Thread.Turn = {
    ordinal: 1,
    first: 1,
    state: running ? "running" : "done",
    startedAt: since,
    endedAt: running ? null : since + SECONDS[moment] * 1000,
    usage: running
      ? {}
      : { "example/model": { input: 21_300, output: 1_900, cacheRead: 0, cacheWrite: 0, cost: 0.09 } },
    isShared: false,
    context: null,
    items: contents.map((content, index) => ({ position: index + 1, createdAt: since, content, parts: [] })),
  };
  const partial = moment === "writing" && running && words > 0 ? says({ text: WORDS.slice(0, words).join("") }) : null;
  return {
    turns: [turn],
    live: { partial, tools: [] },
    running,
    children: [],
    requests: moment === "asking" || moment === "answered" ? [requestAt(since, moment === "answered")] : [],
  };
}
