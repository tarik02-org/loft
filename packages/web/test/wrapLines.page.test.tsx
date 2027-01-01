import { draw } from "./draw.ts";

import { CallId } from "@loft/domain/CallId";
import * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { Tips } from "@loft/ui/Tip";
import { QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { useContext } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

import { queryClient, setSignedIn } from "@loft/client/connection/client";
import { TimelineContext } from "../src/components/timeline/context.ts";
import { openIn } from "@loft/client/timeline/openNames";
import { WorkDetails } from "../src/components/timeline/WorkDetails.tsx";
import { ThreadIdContext } from "@loft/client/thread/longParts";
import { KEYS } from "@loft/client/connection/keys";

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
  queryClient.setQueryData(KEYS.settings, {});
  for (const key of [
    KEYS.policies,
    KEYS.presets,
    KEYS.levels,
    KEYS.zones,
    KEYS.projects,
    KEYS.threads,
    KEYS.requests,
    KEYS.subscriptions,
    KEYS.waits,
    KEYS.outcomes,
    [...KEYS.threads, "older"],
  ]) {
    queryClient.setQueryData(key, []);
  }
});
/** Hears which names are opened, as the timeline does. */
function Hearing({ toggle, children }: { readonly toggle: (name: string) => void; readonly children: ReactNode }) {
  const actions = useContext(TimelineContext);
  return <TimelineContext value={{ ...actions, open: { has: () => false, toggle } }}>{children}</TimelineContext>;
}

it.each([
  ["start_project", "task"],
  ["tell_thread", "message"],
  ["start_thread", "task"],
])("wraps the lines of what %s was given, by a name that its row knows", async (name, argument) => {
  const toggled: Array<string> = [];
  const work = {
    id: "call-7",
    at: 0,
    status: "done",
    content: {
      _tag: "Call",
      call: { callId: CallId.make("call-7"), name, arguments: { [argument]: "Run this:\n\n```sh\nmake all\n```" } },
      result: { _tag: "ToolResult", callId: CallId.make("call-7"), name, text: "Done", isError: false },
      output: "",
      calls: [],
    },
  } as const;
  const { place } = draw(
    <QueryClientProvider client={queryClient}>
      <Tips>
        <ThreadIdContext value={Thread.ThreadId.make("00000000-0000-4000-8000-000000000001")}>
          <Hearing toggle={(opened) => toggled.push(opened)}>
            <WorkDetails work={work} />
          </Hearing>
        </ThreadIdContext>
      </Tips>
    </QueryClientProvider>,
  );
  const button = await Effect.runPromise(
    Effect.sync(() => place.querySelector<HTMLElement>('[aria-label="Wrap lines"]')).pipe(
      waitUntil("the button of the code", (found) => found !== null),
    ),
  );
  flushSync(() => {
    button.click();
  });
  expect(toggled).toHaveLength(1);
  // A row is told only of the names that begin with an ID in it.
  expect(openIn(new Set(toggled))({ kind: "work", id: work.id, work })).toBe(toggled[0]);
});
