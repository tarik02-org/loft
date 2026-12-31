import { draw } from "./draw.ts";

import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import { Listed } from "@loft/plugin/web/Listed";
import type { MarkedThing } from "@loft/plugin/web/Listed";
import { Tips } from "@loft/ui/Tip";
import { QueryClientProvider } from "@tanstack/react-query";
import { useContext } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { beforeAll, expect, it, vi } from "vite-plus/test";

import { queryClient, setSignedIn } from "@loft/client/connection/client";
import { TimelineContext } from "../src/components/timeline/context.ts";
import { MessageMarks } from "../src/components/timeline/MessageMarks.tsx";
import { contributedTo } from "@loft/plugin/host/contributed";
import type * as Plugins from "../src/plugins/plugins.ts";
import { ThreadIdContext } from "@loft/client/thread/longParts";

const THREAD = ThreadId.make("00000000-0000-4000-8000-000000000001");
const TRACKER = PluginId.make("tracker");
const NOTES = PluginId.make("notes");
/** What was noted from messages, by their positions. */
const NOTED: Readonly<Record<number, ReadonlyArray<MarkedThing>>> = {
  3: [{ id: "1", name: "tides" }],
  7: [
    { id: "2", name: "a" },
    { id: "3", name: "b" },
  ],
};
const nothing = () => null;

vi.mock("../src/plugins/plugins.ts", async (original) => ({
  ...(await original<typeof Plugins>()),
  usePlugins: () => ({
    infos: undefined,
    contributed: [
      contributedTo(Listed, PluginId.make("broken"), {
        at: "message",
        title: "Broken",
        icon: nothing,
        Things: () => {
          throw new Error("no luck");
        },
        Dialog: nothing,
      }),
      contributedTo(Listed, NOTES, {
        at: "message",
        title: "Noted",
        icon: nothing,
        Things: ({ position, children }) => children(NOTED[position] ?? []),
        Dialog: nothing,
      }),
      contributedTo(Listed, TRACKER, {
        at: "message",
        title: "Filed",
        icon: nothing,
        Things: ({ position, children }) => children(position === 7 ? [{ id: "12", name: "Slow login" }] : []),
        Dialog: nothing,
      }),
    ],
  }),
}));

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
});

/** Hears what is opened, as the page of a thread does. */
function Hearing({ hear, children }: { readonly hear: (what: string) => void; readonly children: ReactNode }) {
  const actions = useContext(TimelineContext);
  const openMarked = (plugin: PluginId, id: string) => {
    hear(`${plugin} ${id}`);
  };
  return <TimelineContext value={{ ...actions, openMarked }}>{children}</TimelineContext>;
}
const marksAt = (position: number, hear: (what: string) => void = () => {}) =>
  draw(
    <QueryClientProvider client={queryClient}>
      <Tips>
        <ThreadIdContext value={THREAD}>
          <Hearing hear={hear}>
            <MessageMarks position={position} />
          </Hearing>
        </ThreadIdContext>
      </Tips>
    </QueryClientProvider>,
  ).place;
const namesIn = (place: Element) =>
  [...place.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));

it("marks a message with all that is from it, whichever plugin has it, also where another one breaks", () => {
  expect(namesIn(marksAt(3))).toEqual(["Noted from this: tides"]);
  expect(namesIn(marksAt(7))).toEqual(["Noted from this: a, b", "Filed from this: Slow login"]);
  expect(namesIn(marksAt(5))).toEqual([]);
});

it("leads to the one thing of the plugin that is from there", () => {
  const heard: Array<string> = [];
  const place = marksAt(7, (what) => heard.push(what));
  flushSync(() => {
    place.querySelector<HTMLButtonElement>('button[aria-label^="Filed"]')?.click();
  });
  expect(heard).toEqual([`${TRACKER} 12`]);
});
