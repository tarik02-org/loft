import { CallId } from "@loft/domain/CallId";
import type { ThreadLook } from "@loft/domain/Theme";
import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { useCalm } from "@loft/ui/appearance";
import { useEffect, useState } from "react";

import { TimelineRow } from "#/components/timeline/Timeline.tsx";
import { isWork } from "@loft/client/timeline/row";
import { ThreadIdContext } from "@loft/client/thread/longParts";
import { arranged } from "@loft/client/timeline/folds";
import { timelineRows } from "@loft/client/timeline/makeTimeline";
import type { Row } from "@loft/client/timeline/row";

/** Where the turn in the picture is: that says most of what was chosen last. */
export type Moment = "thinking" | "writing" | "done";

const ID = ThreadId.make("picture");
const SECONDS: Readonly<Record<Moment, number>> = { thinking: 12, writing: 48, done: 51 };
const THOUGHT =
  "The plan reads the whole table for one customer. An index on customer_id and issued_at would leave 50 rows to read, already in order.";
const WORDS =
  "There was no index on the customer, so each request read all 812,440 rows. With one it takes **11 ms** instead of 9.2 s.".split(
    " ",
  );
/** So many are there while nothing moves. */
const SOME = 15;
const A_WORD_MILLISECONDS = 130;
/** How long the whole answer stands before it is written again, in words. */
const REST = 16;

const call = (name: string, args: Thread.ToolCall["arguments"]): Thread.ToolCall => ({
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
const did = (...toolCalls: ReadonlyArray<Thread.ToolCall>): ReadonlyArray<Thread.ItemContent> => [
  says({ toolCalls }),
  ...toolCalls.map(({ callId, name }) => ({ _tag: "ToolResult" as const, callId, name, text: "", isError: false })),
];
const LOOKED = [
  { _tag: "User" as const, text: "Why is the invoice list slow?" },
  ...did(
    call("bash", { command: "psql -f explain.sql", description: "Explain the query" }),
    call("read", { path: "internal/invoices/list.go" }),
  ),
];
const CHANGED = [
  ...LOOKED,
  says({ thinking: "The plan reads the whole table" }),
  ...did(
    call("write", { path: "migrations/0144_invoices_by_customer.sql", content: "" }),
    call("bash", { command: "go test ./...", description: "Run the tests" }),
  ),
];

/** Without a place in a thread nothing can be done with them, and no plugin is asked about them. */
const withoutPlace = (row: Row): Row =>
  row.kind === "user" || row.kind === "assistant" ? { ...row, item: undefined } : row;

/** The rows of the turn, of whose answer so many words are there. */
function rowsAt(moment: Moment, words: number, since: number, look: ThreadLook): ReadonlyArray<Row> {
  const isDone = moment === "done" || words >= WORDS.length;
  const contents = moment === "thinking" ? LOOKED : isDone ? [...CHANGED, says({ text: WORDS.join(" ") })] : CHANGED;
  const running = moment === "thinking" || !isDone;
  const turn: Thread.Turn = {
    ordinal: 1,
    first: 1,
    state: running ? "running" : "done",
    startedAt: since,
    endedAt: running ? null : since + SECONDS[moment] * 1000,
    usage: {},
    isShared: false,
    context: null,
    items: contents.map((content, index) => ({ position: index + 1, createdAt: since, content, parts: [] })),
  };
  const partial =
    moment === "thinking"
      ? says({ thinking: THOUGHT })
      : running && words > 0
        ? says({ text: WORDS.slice(0, words).join(" ") })
        : null;
  const rows = timelineRows({
    turns: [turn],
    live: { partial, tools: [] },
    running,
    children: [],
    requests: [],
    expanded: new Set(),
    look,
  });
  return rows.map(withoutPlace);
}

/** With the line of the turn where it stands. */
const drawnAs = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> =>
  arranged(rows.map((row, index) => ({ kind: "row", row, next: rows[index + 1] }))).flatMap((part) =>
    part.kind === "row" ? [part.row] : [],
  );

/** How a thread looks by what is chosen, made of its own rows. */
export function ThreadPicture({ look, moment }: { readonly look: ThreadLook; readonly moment: Moment }) {
  const isCalm = useCalm();
  const [since] = useState(() => Date.now() - SECONDS[moment] * 1000);
  const [words, setWords] = useState(isCalm ? SOME : 1);
  const isWriting = moment === "writing" && !isCalm;
  useEffect(() => {
    if (!isWriting) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setWords((now) => (now % (WORDS.length + REST)) + 1);
    }, A_WORD_MILLISECONDS);
    return () => {
      window.clearInterval(timer);
    };
  }, [isWriting]);
  return (
    <div aria-hidden inert className="h-92 overflow-hidden px-4 pt-4 max-md:h-96 max-md:px-3">
      <div className="mx-auto max-w-140">
        <ThreadIdContext value={ID}>
          {drawnAs(rowsAt(moment, moment === "done" ? WORDS.length : words, since, look)).map((row, index, all) => (
            <TimelineRow key={row.id} row={row} continues={isWork(row) && isWork(all[index + 1])} />
          ))}
        </ThreadIdContext>
      </div>
    </div>
  );
}
