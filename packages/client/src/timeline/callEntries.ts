import { outermost } from "@loft/domain/CallId";
import type { CallId } from "@loft/domain/CallId";
import { isByApprover, isLeave, isYesOrNo } from "@loft/domain/Request";
import { ASK_TOOL, SPOKEN_ARGUMENTS } from "@loft/domain/OwnTool";
import { isAtWork } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";

import type { Entry } from "#/timeline/entry.ts";
import { outcomeOf } from "#/timeline/outcomes.ts";
import type { Around } from "#/timeline/surroundings.ts";

/** Finds what a turn shows of each call: what it came to, whom it started, and what it asks. */
export function makeCallEntries(
  items: Thread.Turn["items"],
  { outcomes, left, ended, children, reports, waiting, requests }: Around,
  live: Thread.Live | undefined,
) {
  const isWorking = live !== undefined;
  const results = new Map(
    items.flatMap((item) =>
      item.content._tag === "ToolResult" ? [[item.content.callId, { item, content: item.content }] as const] : [],
    ),
  );
  const isChild = (id: Thread.ThreadId) => children.some((child) => child.id === id);
  /** Those of a call, with what a script's calls asked. */
  const askedBy = (callId: CallId) =>
    requests.filter((request) => !isChild(request.threadId) && outermost(request.callId) === callId);

  /** A subagent, with what it asks: nobody looks at its own tab. */
  const subagentOf = (child: Thread.Thread, at: number): ReadonlyArray<Entry> => {
    const report = reports.find(({ content }) => content.threadId === child.id);
    const isWaiting = waiting.includes(child.id);
    const working = child.state === "running" || report === undefined || report.content.state === "waiting";
    const subagent: Entry = {
      _tag: "Subagent",
      subagent: {
        id: child.parent?.callId ?? child.id,
        title: child.title,
        startedAt: at,
        threadId: child.id,
        state: working
          ? isAtWork(child)
            ? "running"
            : isWaiting || child.state === "running"
              ? "waiting"
              : "stopped"
          : report.content.state,
        text: report?.content.text,
        endedAt: working ? undefined : report.createdAt,
      },
    };
    return [
      subagent,
      ...requests
        .filter(({ threadId }) => threadId === child.id)
        .map((request): Entry => ({ _tag: "Request", request, by: child.title })),
    ];
  };

  return (call: Thread.ToolCall, index: number, item: Thread.ItemHead, at: number): ReadonlyArray<Entry> => {
    const told = results.get(call.callId);
    const isLeft = told?.content.left === "goesOn";
    // What the agent was told in place of a result is no word of the call.
    const answer = isLeft ? outcomeOf(outcomes, call.callId) : told;
    const result = answer?.content;
    const going = left.find((one) => one.callId === call.callId);
    const tool = going ?? live?.tools.find((one) => one.callId === call.callId);
    const child = children.find(({ parent }) => parent?.callId === call.callId);
    if (child !== undefined) {
      return subagentOf(child, at);
    }
    const calls = result?.calls ?? tool?.calls ?? [];
    const callOf = (id: CallId) => (id === call.callId ? call : calls.find(({ callId }) => callId === id));
    const requested = askedBy(call.callId);
    const answered = requested.flatMap(({ id, ask, answer: said, leftAt, threadId, callId }) =>
      isLeave(ask) && isYesOrNo(said)
        ? [{ id, ask, answer: said, leftAt, by: undefined, threadId, callId, call: callOf(callId) }]
        : [],
    );
    // What an approver said had no card that it would take the place of. It is under the row of its call.
    const asked = requested
      .filter(({ answer: said }) => !isByApprover(said))
      .map((request): Entry => ({ _tag: "Request", request, by: undefined, call: callOf(request.callId) }));
    if (call.name === ASK_TOOL && asked.length > 0) {
      // The questions say all that a row for the call would.
      return asked;
    }
    if (SPOKEN_ARGUMENTS.has(call.name) && result?.isError !== true) {
      // It stands there as what the agent says.
      return [];
    }
    const row: Entry = {
      _tag: "Work",
      work: {
        id: call.callId,
        at,
        status:
          result === undefined
            ? going !== undefined || (isWorking && !isLeft)
              ? "running"
              : (ended.find((one) => one.callId === call.callId)?.state ?? "stopped")
            : result.stopped === true || result.left === "notRun"
              ? "stopped"
              : result.isError
                ? "failed"
                : "done",
        item,
        ...(answered.length === 0 ? {} : { answered }),
        content: {
          _tag: "Call",
          call,
          index,
          result,
          sgr: tool?.sgr,
          callLink: result?.callLink ?? tool?.callLink,
          answer: answer?.item,
          output: tool?.output ?? "",
          calls,
          goesOn: going !== undefined,
          silence: going?.silence,
          isUnheard: isLeft && going === undefined && answer === undefined,
        },
      },
    };
    const byScript = children
      .filter(({ parent }) => parent?.callId.startsWith(`${call.callId}/`))
      .flatMap((started) => subagentOf(started, at));
    return [row, ...asked, ...byScript];
  };
}
