import { draw } from "./draw.ts";

import type { Call } from "@loft/client/timeline/callTexts";
import { CallId } from "@loft/domain/CallId";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { CommandDetails } from "../src/components/timeline/details/CommandDetails.tsx";
import { views } from "./keptViews.ts";

it.each([true, false])("keeps the same searchable text when command colors are off (running: %s)", (running) => {
  const person = views();
  const output = "FAIL src/main.ts:12:5";
  const sgr: Call["sgr"] = [
    [0, "1;31"],
    [4, "0"],
  ];
  const content: Call = {
    _tag: "Call",
    call: { callId: CallId.make("c"), name: "bash", arguments: { command: "pnpm test" } },
    result: running
      ? undefined
      : { _tag: "ToolResult", name: "bash", callId: CallId.make("c"), text: output, isError: true, sgr },
    output: running ? output : "",
    sgr: running ? sgr : undefined,
    calls: [],
  };

  const card = (shown: Call) => (
    <ViewsContext value={{ place: views(), person, tab: "one", path: [] }}>
      <CommandDetails content={shown} />
    </ViewsContext>
  );
  const { place, redraw } = draw(card({ ...content, result: undefined, output: "starting", sgr: undefined }));
  const answer = place.querySelector("[data-answer][data-find]");
  redraw(card(content));
  expect(place.querySelector("[data-answer]")).toBe(answer);
  expect(answer?.textContent).toBe(output);
  expect(answer?.querySelector("span[style]")?.textContent).toBe("FAIL");
  flushSync(() => person.set({ tab: "", key: "thread/command-colors" }, false));
  expect(answer?.querySelector("span[style]")).toBeNull();
  expect(answer?.textContent).toBe(output);
});
