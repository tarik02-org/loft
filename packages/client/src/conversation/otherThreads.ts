import { byId } from "@loft/domain/projectTree";

import { begunBy, firstOf, fullName, threadList } from "#/projects/threadList.ts";
import { useBringThreads } from "#/queries/broughtThreads.ts";
import { useOfThreads } from "#/queries/lists.ts";
import { useWorkLists } from "#/queries/together.ts";
import { useThreadId } from "#/thread/longParts.ts";
import type { Call } from "#/timeline/callTexts.ts";
import { textIn, threadIn } from "#/timeline/toolCalls.ts";

/** What the agent wrote to the one of another thread, and that thread: there already, or begun with it. */
export function useOtherThread({ call }: Call) {
  const here = useThreadId();
  const named = textIn(call, "thread");
  const { forward } = call.arguments;
  useBringThreads([named === undefined ? undefined : threadIn(named)]);
  return {
    text: textIn(call, "message") ?? textIn(call, "task"),
    /** What it handed on, as it named that: by a place, or by its words. */
    forwarded: Array.isArray(forward) ? forward.filter((one) => typeof one === "string") : [],
    isNew: named === undefined,
    thread: useOfThreads((threads) =>
      named === undefined
        ? begunBy(threads, { threadId: here, callId: call.callId })
        : threads.find(({ id }) => id === threadIn(named)),
    ),
  };
}

/** The project that an agent started with a call, by its whole name, and the thread to go to in it. */
export function useStartedProject({ call }: Call) {
  const lists = useWorkLists();
  const id = begunBy(lists.threads, { threadId: useThreadId(), callId: call.callId })?.projectId;
  const project = lists.projects.find((one) => one.id === id);
  const entry = threadList(lists, "").find((one) => one.project.id === id);
  return project === undefined
    ? undefined
    : {
        id: project.id,
        name: fullName(byId(lists.projects), project.id),
        thread: entry === undefined ? undefined : firstOf(entry),
      };
}
