import { markOf } from "@loft/domain/View";
import { describe, expect, it } from "@effect/vitest";

import { settled } from "./settled.ts";

const [MINE, THEIRS, OLDER] = ['"mine"', '"theirs"', '"older"'];
const NOTHING = { value: null, others: null };
/** What a page wants of a draft, and what it knows that the server may have. */
const says = (value: string | null, ...known: ReadonlyArray<string | null>) => ({
  value: { value, known: known.map(markOf) },
});

describe("a draft", () => {
  it("goes on while nobody else has written there", () => {
    expect(settled(NOTHING, says(MINE, null), false)).toEqual({ value: MINE, others: null });
    expect(settled({ value: OLDER, others: null }, says(MINE, null, OLDER), true)).toEqual({
      value: MINE,
      others: null,
    });
    expect(settled({ value: MINE, others: null }, says(null, MINE), false)).toEqual(NOTHING);
  });

  it("that was written elsewhere too is kept beside the one that the person sees", () => {
    const both = { value: MINE, others: `[${THEIRS}]` };
    expect(settled({ value: THEIRS, others: null }, says(MINE, OLDER), false)).toEqual(both);
    // The same once more, as its answer was lost.
    expect(settled(both, says(MINE, OLDER), false)).toEqual(both);
    expect(settled({ value: MINE, others: null }, says(THEIRS, OLDER), true)).toEqual(both);
  });

  it("is not taken away with what was written of it elsewhere since", () => {
    const now = { value: THEIRS, others: null };
    expect(settled(now, says(null, MINE), false)).toEqual(now);
    expect(settled(now, says(null, MINE), true)).toEqual(now);
  });

  it("is there again once more is written of it than was sent elsewhere", () => {
    expect(settled(NOTHING, says(MINE, OLDER), false)).toEqual({ value: MINE, others: null });
    expect(settled(NOTHING, says(MINE, OLDER), true)).toEqual({ value: MINE, others: null });
  });

  it("that goes leaves its place to the last of the others, unless they go too", () => {
    const both = { value: MINE, others: `[${OLDER},${THEIRS}]` };
    expect(settled(both, says(null, MINE), false)).toEqual({ value: THEIRS, others: `[${OLDER}]` });
    expect(settled(both, { ...says(null, MINE), others: { value: null } }, false)).toEqual(NOTHING);
  });

  it("changes places with another one by what the person chose", () => {
    const both = { value: MINE, others: `[${THEIRS}]` };
    const chosen = { ...says(THEIRS, MINE), others: { value: `[${MINE}]` } };
    expect(settled(both, chosen, false)).toEqual({ value: THEIRS, others: `[${MINE}]` });
    expect(settled(both, { others: { value: null } }, false)).toEqual({ value: MINE, others: null });
  });
});
