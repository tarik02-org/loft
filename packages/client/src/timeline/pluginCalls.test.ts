import { CallId } from "@loft/domain/CallId";
import { PluginId } from "@loft/domain/Plugin";
import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type * as Schema from "effect/Schema";
import { afterEach, expect, it } from "vite-plus/test";

import { showCallsOf } from "#/timeline/pluginCalls.ts";
import type { Work } from "#/timeline/row.ts";
import { groupSummary, kindOf, sameKind, workLabel } from "#/timeline/toolLabels.ts";

const call = (name: string, args: Schema.JsonObject, status: Work["status"] = "done"): Work => ({
  id: JSON.stringify([name, args]),
  at: 0,
  status,
  content: {
    _tag: "Call",
    call: { callId: CallId.make("c"), name, arguments: args },
    result: undefined,
    output: "",
    calls: [],
  },
});
const show = () => {
  showCallsOf([
    {
      plugin: PluginId.make("notes"),
      thing: {
        icon: "book",
        kind: "knowledge",
        together: (count) => (count === 1 ? "Used its notes" : `Used its notes ${count} times`),
        labels: {
          notes_add: callLabel(callVerbs("Writing down", "Wrote down", "Did not write down", "writing down"), (one) =>
            textIn(one, "title"),
          ),
          // One of Loft's own is as it was.
          bash: () => "not this",
        },
      },
    },
  ]);
};
afterEach(() => {
  showCallsOf([]);
});

it("says of calls what their plugin does, by itself and with other work, for as long as it runs", () => {
  const add = call("notes_add", { title: "Tides" });
  const works = [add, call("notes_add", { title: "Ebb" }, "stopped"), call("bash", { command: "ls" })];
  show();
  expect(works.map((work) => workLabel(work))).toEqual(["Wrote down Tides", "Stopped · writing down Ebb", "ls"]);
  // Without what it is about, it has the name of the tool.
  expect(workLabel(call("notes_add", { title: 3 }))).toBe("notes_add");
  expect(kindOf(add).icon).toBe("book");
  expect(sameKind(works.slice(0, 2))).toBe("book");
  expect(groupSummary(works)).toBe("Used its notes 2 times and ran 1 command");
  showCallsOf([]);
  expect(workLabel(add)).toBe("notes_add");
  expect(groupSummary(works)).toBe("Used 2 tools and ran 1 command");
});
