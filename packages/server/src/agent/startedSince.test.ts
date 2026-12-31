import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import type { BegunWork, Fate } from "../threads/begunWork.ts";
import { startedNews } from "./startedSince.ts";

const begun = (name: string, fate: Fate, isProject = true): BegunWork => ({
  threadId: ThreadId.make(`thread-${name}`),
  title: `${name} thread`,
  projectId: ProjectId.make(`project-${name}`),
  project: name,
  isProject,
  beside: [],
  fate,
});

it("tells an agent once what became of what it started, and nobody else", () => {
  const last = { isForgotten: false, isForOutside: false };
  const old = begun("Old", "settled");
  const first = startedNews([old, begun("Tides", "goesOn")], { ...last, known: undefined });
  const later = [old, begun("Tides", "settled"), begun("Lamp", "stopped"), begun("Pier", "deleted", false)];
  const outside = startedNews(later, { ...last, known: first.known, isForOutside: true });
  const second = startedNews(later, { ...last, known: outside.known });
  const third = startedNews(later, { ...last, known: second.known });
  const back = startedNews([old, begun("Tides", "goesOn")], { ...last, known: third.known });
  const again = startedNews(later.slice(0, 2), { ...last, known: back.known });
  expect([first, outside, third, back].map(({ text }) => text)).toEqual(["", "", "", ""]);
  expect(second.text.split("\n")).toEqual([
    "- Deleted by the person: [@Pier thread](loft:thread/thread-Pier)",
    "- Stopped: [@Lamp](loft:project/project-Lamp)",
    "- Settled by the person: [@Tides](loft:project/project-Tides)",
  ]);
  expect(again.text).toBe("- Settled by the person: [@Tides](loft:project/project-Tides)");
});
