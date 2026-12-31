import { draw } from "./draw.ts";
import type * as Schema from "effect/Schema";
import { CallId } from "@loft/domain/CallId";
import * as Thread from "@loft/domain/Thread";
import { QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { beforeAll, expect, it } from "vite-plus/test";

import { queryClient, setSignedIn } from "@loft/client/connection/client";
import { WorkDetails } from "../src/components/timeline/WorkDetails.tsx";
import { ThreadIdContext } from "@loft/client/thread/longParts";

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
});
type Said = Pick<Thread.ToolResultItem, "text" | "exitCode" | "answer" | "isCleaned"> & { readonly isError?: boolean };

/** What an opened call shows, and which part of that is its output. */
function shown(name: string, given: Schema.JsonObject, said: Said, isBrief = false) {
  const { isError = false } = said;
  const result = { _tag: "ToolResult", callId: CallId.make("c"), name, ...said, isError } as const;
  const work = {
    id: "w",
    at: 0,
    status: isError ? "failed" : "done",
    content: {
      _tag: "Call",
      call: { callId: CallId.make("c"), name, arguments: given },
      result,
      output: "",
      calls: [],
      ...(isBrief ? { answer: { position: 2, createdAt: 0, content: result, parts: [], isBrief: true as const } } : {}),
    },
  } as const;
  const { place } = draw(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        ThreadIdContext,
        { value: Thread.ThreadId.make("00000000-0000-4000-8000-000000000001") },
        createElement(WorkDetails, { work }),
      ),
    ),
  );
  return { all: place.textContent, output: place.querySelector('[aria-label="Output"]')?.textContent };
}

it("shows how a command ended beside what it printed, whatever that looks like", () => {
  const text = "Exit code 9\n\nExit code 3";
  const failed = shown(
    "bash",
    { command: "make" },
    { text, isError: true, exitCode: 3, answer: { start: 0, end: 11 } },
  );
  expect(failed.output).toBe("Exit code 9");
  expect(failed.all).toContain("exit 3");
  const silent = shown("bash", { command: "true" }, { text: "(no output)", exitCode: 0, answer: { start: 0, end: 0 } });
  expect(silent.output).toBe("No output.");
  expect(silent.all).not.toContain("exit");
});

it("does not say that there was no output while that is not here yet", () => {
  const { all } = shown("bash", { command: "make" }, { text: "", exitCode: 0 }, true);
  expect(all).toContain("make");
  expect(all).not.toContain("No output.");
});

it("shows why a command ended that did not end by itself, and no code", () => {
  const killed = shown("bash", { command: "make" }, { text: "begun\n\nKilled after 1 seconds", isError: true });
  expect(killed.output).toBe("begun\n\nKilled after 1 seconds");
  expect(killed.all).not.toContain("exit");
});

it("shows all that a tool answered that says nothing of its answer", () => {
  const text = "one\n\n<harness>\n[info] two\n</harness>";
  for (const name of ["cook", "tracker__find", "codemode"]) {
    expect(shown(name, {}, { text }).all).toContain(text);
  }
  // As in conversations from before.
  expect(shown("bash", { command: "make" }, { text: "why\n\nExit code 3", isError: true }).output).toBe(
    "why\n\nExit code 3",
  );
});

it("shows the lines of a file, and not what is said to the agent of them", () => {
  const text = "two\nthree\n\n<harness>\n[info] 1 more line in file\n</harness>";
  const { all } = shown("read", { path: "a.txt", offset: 2 }, { text, answer: { start: 0, end: 9 } });
  expect(all).toContain("L2-3");
  expect(all).toContain("three");
  expect(all).not.toContain("more line");
});

it("shows nothing of what was taken for text and is none, as in conversations from before", () => {
  // A row of what `read` gave of a picture whose beginning was lost.
  const text = "V\uFFFD \uFFFD\uFFFD-@J\uFFFDFC\uFFFD!zB+\uFFFDr\uFFFDm'\uFFFD\uFFFD\uFFFD\uFFFD%\uFFFD*\n".repeat(118);
  const read = shown("read", { path: "/tmp/try/shots/picked.png" }, { text, answer: { start: 0, end: text.length } });
  expect(read.all).toContain("picked.png");
  expect(read.all).toContain("Not text");
  expect(read.all).not.toContain("L1");
  expect(read.all).not.toContain("\uFFFD");
  expect(shown("bash", { command: "cat a.png" }, { text, exitCode: 0 }).output).toBe("Not text.");
});

it("says in one line that an output was cleaned up, whatever the tool, and shows no other in its place", () => {
  const said = { text: "Output cleaned up", answer: { start: 0, end: 0 }, isCleaned: true } as const;
  const failed = shown("bash", { command: "make" }, { ...said, exitCode: 3, isError: true });
  expect(failed.output).toBe("");
  expect(failed.all).toContain("make");
  expect(failed.all).toContain("exit 3");
  const others = [
    failed,
    shown("read", { path: "a.txt" }, said),
    shown("read", { path: "a.txt" }, { ...said, isError: true }),
    shown("tracker__find", { words: "pears" }, said),
    shown("codemode", { code: "1" }, said),
    shown("look", { for: "words" }, said),
  ];
  expect(others.map(({ all }) => all.split("Output cleaned up").length - 1)).toEqual(others.map(() => 1));
  expect(shown("read", { path: "a.txt" }, said).all).not.toContain("L1");
});
