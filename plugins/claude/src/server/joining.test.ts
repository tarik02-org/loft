import { describe, expect, it } from "vite-plus/test";

import { joinedLines, wholeSteps } from "./joining.ts";

const said = (uuid: string) => ({ type: "user", uuid, message: { content: uuid } });
const answer = (uuid: string) => ({
  type: "assistant",
  uuid,
  message: { id: uuid, content: [{ type: "text", text: uuid }], stop_reason: "end_turn" },
});
const calls = (uuid: string) => ({
  type: "assistant",
  uuid,
  message: { id: uuid, content: [{ type: "tool_use", id: uuid, name: "bash", input: {} }], stop_reason: "tool_use" },
});
const result = (of: string) => ({
  type: "user",
  uuid: `${of} done`,
  message: { content: [{ type: "tool_result", tool_use_id: of, content: "ok" }] },
});
const note = { type: "tools-used" };

const boundary = (uuids: ReadonlyArray<string>) => ({
  type: "system",
  subtype: "compact_boundary",
  uuid: "boundary",
  parentUuid: null,
  compactMetadata: { trigger: "manual", postTokens: 200, preservedMessages: { anchorUuid: "summary", uuids } },
});
const summary = {
  type: "user",
  uuid: "summary",
  parentUuid: "boundary",
  isCompactSummary: true,
  message: { content: "" },
};

describe("how much of a session a copy can have", () => {
  it.each([
    ["an answer", [said("a"), answer("b"), note], 2],
    ["no message without an answer", [said("a"), answer("b"), said("c"), note], 2],
    ["all that calls came to", [said("a"), calls("b"), result("b"), note], 3],
    ["no call that is open", [said("a"), calls("b"), result("b"), note, calls("c"), note], 3],
    ["no step with a call that goes on", [said("a"), answer("b"), said("c"), calls("d"), calls("e"), result("d")], 2],
    ["nothing where no step is over", [said("a"), calls("b")], undefined],
    ["nothing where none is since a summary", [said("a"), answer("b"), boundary([]), summary, calls("c")], undefined],
    ["what came with a summary", [said("a"), answer("b"), boundary([]), summary, calls("c"), result("c")], 6],
  ])("is %s", (_name, lines, whole) => {
    expect(wholeSteps(lines)).toBe(whole);
  });
});

describe("the lines of a summary that was made beside a session", () => {
  const session = [said("a"), answer("b"), note, said("c"), calls("d"), result("d")];

  it("have all that was said since behind the summary, and no line of the session is changed", () => {
    const joined = joinedLines({ session, copied: 2, written: [note, boundary(["b"]), summary, said("command")] });
    const uuids = ["b", "c", "d", "d done"];
    expect(joined?.lines).toEqual([
      {
        ...boundary([]),
        logicalParentUuid: "d done",
        compactMetadata: {
          trigger: "manual",
          postTokens: 200,
          preservedSegment: { headUuid: "b", anchorUuid: "summary", tailUuid: "d done" },
          preservedMessages: { anchorUuid: "summary", uuids, allUuids: uuids },
        },
      },
      summary,
    ]);
    expect(joined?.stays.map(({ uuid }) => uuid)).toEqual(uuids);
    expect(joined?.size).toBe(200);
  });
  it("name nothing that the program added to the copy alone", () => {
    const joined = joinedLines({ session, copied: 2, written: [answer("made up"), boundary(["made up"]), summary] });
    expect(joined?.stays.map(({ uuid }) => uuid)).toEqual(["c", "d", "d done"]);
  });
  it.each([
    ["there is no summary", [boundary(["b"])]],
    ["the summary hangs elsewhere", [boundary(["b"]), { ...summary, parentUuid: "b" }]],
    ["the boundary is of another form", [{ ...boundary(["b"]), compactMetadata: "manual" }, summary]],
    ["nothing was written", []],
  ])("are none where %s", (_name, written) => {
    expect(joinedLines({ session, copied: 2, written })).toBeUndefined();
  });
  it("are none where the session was summed up itself meanwhile", () => {
    const own = { ...boundary([]), uuid: "its own" };
    const written = [boundary(["b"]), summary];
    expect(joinedLines({ session: [...session, own], copied: 2, written })).toBeUndefined();
  });
});
