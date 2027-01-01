import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import { positionOf, startOf } from "#/thread/find.ts";
import { bash, itemAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { callIn } from "#/timeline/entries.ts";
import { makeFolds } from "#/timeline/folds.ts";
import { makeTimeline, timelineRows } from "#/timeline/makeTimeline.ts";
import { makeNames } from "#/timeline/names.ts";
import * as RowId from "#/timeline/rowId.ts";
import type { TimelineInput } from "#/timeline/row.ts";

it("keeps earlier work and its folds in place through streaming, storage and reading above a gap", () => {
  let reads = 0;
  let visits = 0;
  const history = Array.from({ length: 1000 }, (_, i) => {
    const p = i * 3 + 100;
    const turn = turnOf([userAt(p), itemAt(p + 1, says("done", [], "thinking"))]);
    const items = turn.items.map((item) => ({
      ...item,
      get content() {
        reads += 1;
        return item.content;
      },
    }));
    return {
      ...turn,
      get items() {
        visits += 1;
        return items;
      },
    };
  });

  const tail = turnOf([userAt(3100)], { state: "running", endedAt: null });
  const input: TimelineInput = {
    turns: [...history, tail],
    gaps: [{ after: 0, upTo: 99 }],
    live: { partial: says("hi"), tools: [] },
    running: true,
    children: [],
    requests: [],
    expanded: new Set(),
    look: USUAL_LOOK,
  };

  const draw = makeTimeline();
  const fold = makeFolds();
  const names = makeNames();
  const initial = draw(input);
  const key = names(initial, () => true).of.get(RowId.LIVE_TEXT);
  const parts = fold(initial);

  visits = 0;
  reads = 0;
  const more = draw({ ...input, live: { ...input.live, partial: says("hi there") } });
  const next = fold(more);
  const changed = next.filter((part, i) => part !== parts[i]).length;
  const streamed = reads;
  const visited = visits;
  names(more, () => true);

  const saved = {
    ...input,
    turns: [...history, turnOf([userAt(3100), itemAt(3101, says("hi there"))])],
    live: { partial: null, tools: [] },
    running: false,
  };
  reads = 0;
  const stored = draw(saved);
  const saving = reads;
  const id = stored.at(-1)?.id ?? "";
  expect(names(stored, () => true).of.get(id)).toBe(key);

  const above = { ...saved, turns: [turnOf([userAt(1)]), ...saved.turns], gaps: [{ after: 1, upTo: 99 }] };
  reads = 0;
  const loaded = draw(above);
  const prepending = reads;

  expect(loaded).toEqual(timelineRows(above));
  expect(names(loaded, () => true).of.get(id)).toBe(key);
  expect(key).toBeDefined();
  expect(positionOf(above.turns, id)).toBe(3101);
  expect(startOf(above.turns, { _tag: "Row", id, after: [] })).toBe(3101);
  expect({ streamed, saving, prepending, visited }).toEqual({ streamed: 0, saving: 0, prepending: 0, visited: 0 });
  expect(changed).toBeLessThan(10);
});

it("anchors a repeated call at its first position and describes the latest turn after reading more", () => {
  const older = bash("same", "old");
  const newer = bash("same", "new");
  const tail = [turnOf([itemAt(9, says("", [newer])), itemAt(10, says("", [bash("same", "again")]))])];
  expect(positionOf(tail, newer.callId)).toBe(9);

  const all = [turnOf([itemAt(1, says("", [older]))]), ...tail];
  expect(positionOf(all, newer.callId)).toBe(1);
  expect(callIn(all)(newer.callId)).toBe(newer);
});
