import { ProjectId } from "@loft/domain/Project";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { tabOf } from "../src/client/Tab.ts";
import { makeTab } from "../src/web/Tab.tsx";

it("does nothing with a tab that another version of its plugin has kept, and breaks nothing", () => {
  const closed: Array<string> = [];
  const { mention, onClose } = makeTab(
    tabOf({
      plugin: "tides",
      name: "tide",
      params: Schema.Struct({ harbour: Schema.String }),
      mention: ({ harbour }) => ({ kind: "tide", id: harbour }),
    }),
    {
      render: ({ params }) => params.harbour,
      Label: ({ params, children }) => children({ title: params.harbour, icon: null }),
      onClose: ({ harbour }) => {
        closed.push(harbour);
      },
    },
  );
  const kept = [{ harbour: "Dover" }, { port: 7 }, null];
  kept.forEach(onClose);
  expect(closed).toEqual(["Dover"]);
  expect(kept.map((params) => mention(params, ProjectId.make("p")))).toEqual([
    { plugin: "tides", kind: "tide", id: "Dover" },
    undefined,
    undefined,
  ]);
});
