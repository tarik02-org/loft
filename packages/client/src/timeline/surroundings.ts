import { outermost } from "@loft/domain/CallId";
import type { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import type { Request } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";

import { isReadAfter } from "#/thread/threadView.ts";
import type { TimelineInput } from "#/timeline/row.ts";

type ReportHead = Thread.ItemHead & { readonly content: Thread.ReportItem };
export type OutcomeHead = Thread.ItemHead & { readonly content: Thread.OutcomeItem };

/** What a turn shows that is not in its items: subagents, their answers, and what was asked of the person. */
export interface Around {
  readonly previous: Thread.ChoiceItem | ModelId | undefined;
  readonly models: TimelineInput["models"];
  /** What calls came to that the agent went on without, and what those are that still run. */
  readonly outcomes: ReadonlyArray<OutcomeHead>;
  readonly left: ReadonlyArray<Thread.Live["tools"][number]>;
  /** Those that have ended, and of which the agent has not heard. */
  readonly ended: NonNullable<Thread.Thread["endedCalls"]>;
  readonly children: ReadonlyArray<Thread.Thread>;
  /** The latest of each of them, which may have come in a later turn. */
  readonly reports: ReadonlyArray<ReportHead>;
  /** Those of them that will be woken by themselves. */
  readonly waiting: ReadonlyArray<Thread.ThreadId>;
  readonly requests: ReadonlyArray<Request>;
  /** The model that could not go on at its end, if the thread did by itself with something else. */
  readonly insteadOf: ModelId | undefined;
}

/** The last one counts, and what is told ahead of a gap may stand before some of what is here. */
const isLater = (item: Thread.ItemHead, known: Thread.ItemHead | undefined) =>
  known === undefined || known.position < item.position;

/** Finds what is around each turn without going through all of it for each. */
export function surroundings({
  turns,
  models,
  live,
  ended = [],
  children,
  waiting = [],
  requests,
  gaps = [],
  later = [],
}: Omit<TimelineInput, "expanded" | "running">) {
  const going = live.tools.filter(({ isLeft }) => isLeft);
  const childIds = new Set(children.map(({ id }) => id));
  const childrenBy = Map.groupBy(children, ({ parent }) => parent && outermost(parent.callId));
  const requestsBy = Map.groupBy(requests, ({ threadId, callId }) =>
    childIds.has(threadId) ? threadId : outermost(callId),
  );
  const reports = new Map<Thread.ThreadId, ReportHead>();
  const outcomes = new Map<CallId, OutcomeHead>();
  /** By the first position of the turn before. */
  const insteadOf = new Map<number, ModelId>();
  const note = (item: Thread.ItemHead) => {
    const { content } = item;
    if (content._tag === "Report" && isLater(item, reports.get(content.threadId))) {
      reports.set(content.threadId, { ...item, content });
    } else if (
      content._tag === "Outcome" &&
      content.state !== "silent" &&
      isLater(item, outcomes.get(content.callId))
    ) {
      outcomes.set(content.callId, { ...item, content });
    }
  };
  for (const item of later) {
    note(item);
  }
  const previous = new Map<Thread.Turn, Thread.ChoiceItem | ModelId>();
  let lastModel: Around["previous"];
  for (const [index, turn] of turns.entries()) {
    const { items, usage } = turn;
    const lastPosition = turns[index - 1]?.items.at(-1)?.position;
    if (lastPosition !== undefined && !isReadAfter({ gaps }, lastPosition)) {
      lastModel = undefined;
    }
    // The change for the next message is written at the end of the turn that paid for the previous one.
    const [used, another] = Object.keys(usage);
    if (used !== undefined && another === undefined && (typeof lastModel !== "object" || lastModel.model !== used)) {
      lastModel = ModelId.make(used);
    }
    if (lastModel !== undefined) {
      previous.set(turn, lastModel);
    }
    for (const item of items) {
      note(item);
      if (item.content._tag === "Choice") {
        lastModel = item.content;
      } else if (item.content._tag === "Handover" && typeof lastModel === "object") {
        lastModel = lastModel.model;
      }
      if (item.content._tag === "Restart" && item.content.insteadOf !== undefined) {
        const before = turns[index - 1];
        const last = before?.items.at(-1)?.position ?? 0;
        // Behind a gap nobody knows which one that was.
        if (!gaps.some(({ after }) => after >= last && after < item.position)) {
          insteadOf.set(before?.first ?? 0, item.content.insteadOf);
        }
      }
    }
  }
  return (turn: Thread.Turn): Around => {
    const elsewhere = { models, previous: previous.get(turn), insteadOf: insteadOf.get(turn.first) };
    if (children.length + requests.length + outcomes.size + going.length + ended.length === 0) {
      return { outcomes: [], left: [], ended, children, reports: [], waiting: [], requests, ...elsewhere };
    }
    const callIds = turn.items.flatMap(({ content }) =>
      content._tag === "Assistant" ? content.toolCalls.map(({ callId }) => callId) : [],
    );
    const own = callIds.flatMap((callId) => childrenBy.get(callId) ?? []);
    const reported = own.flatMap(({ id }) => reports.get(id) ?? []);
    const asked = [...callIds, ...own.map(({ id }) => id)].flatMap((id) => requestsBy.get(id) ?? []);
    return {
      outcomes: callIds.flatMap((callId) => outcomes.get(callId) ?? []),
      left: going.filter(({ callId }) => callIds.includes(callId)),
      ended: ended.filter(({ callId }) => callIds.includes(callId)),
      children: own,
      reports: reported,
      waiting: own.flatMap(({ id }) => (waiting.includes(id) ? [id] : [])),
      requests: asked,
      ...elsewhere,
    };
  };
}
