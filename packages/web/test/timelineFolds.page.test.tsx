import { makeTimeline } from "@loft/client/timeline/makeTimeline";
import { itemAt, says, turnOf, userAt } from "@loft/client/testing/turns";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { Fold } from "@loft/ui/Fold";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { DrawnRows } from "#/components/timeline/Timeline.tsx";
import { makeNearRows } from "#/components/timeline/nearRows.ts";

vi.mock("@loft/ui/Fold", { spy: true });

it("streams without drawing closed folds again", () => {
  const root = createRoot(document.createElement("div"));
  const near = makeNearRows();
  const draw = makeTimeline();
  const turns = Array.from({ length: 500 }, (_, i) =>
    turnOf([userAt(i * 2 + 1), itemAt(i * 2 + 2, says("done", [], "thinking"))]),
  );
  turns.push(turnOf([userAt(1001)], { state: "running", endedAt: null }));

  const show = (text: string) => {
    const rows = draw({
      turns,
      live: { partial: says(text), tools: [] },
      children: [],
      requests: [],
      running: true,
      expanded: new Set(),
      look: USUAL_LOOK,
    });
    flushSync(() =>
      root.render(
        <DrawnRows
          rows={rows}
          open={new Set()}
          near={near}
          nameOf={(id) => id}
          arriving={new Set()}
          gone={new Map()}
          isAtEnd
        />,
      ),
    );
  };

  try {
    show("hi");
    expect(vi.mocked(Fold).mock.calls.length).toBeGreaterThanOrEqual(500);
    vi.mocked(Fold).mockClear();
    show("hi there");
    expect(vi.mocked(Fold).mock.calls.length).toBe(0);
  } finally {
    root.unmount();
  }
});
