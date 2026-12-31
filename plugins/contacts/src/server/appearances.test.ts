import { CallId } from "@loft/domain/CallId";
import type { ItemContent, UserItem } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import { expect, it } from "vite-plus/test";

import { appearancesIn } from "./appearances.ts";

const ANNA = "00000000-0000-4000-8000-000000000001";
const anna: Known = { service: "pier", place: "https://pier.example", id: "7", handle: "anna" };
const TEXT = `Ask [@Anna](loft:contacts/person/${ANNA}) and [@Anna K.](loft:contacts/person/${ANNA}), see [@app#7](loft:coding/pull/7)`;
const user = (more: Partial<UserItem> = {}): ItemContent => ({ _tag: "User", text: TEXT, ...more });

it("knows whom the person names, each once", () => {
  expect(appearancesIn(user())).toEqual([{ how: "named", contactId: ANNA }]);
});

it("takes nobody's word but the person's for whom they speak of", () => {
  expect(appearancesIn(user({ from: "agent" }))).toEqual([]);
  expect(appearancesIn(user({ from: "outside", writer: anna }))).toEqual([{ how: "wrote", who: anna }]);
  const said: ItemContent = { _tag: "Assistant", text: TEXT, thinking: "", toolCalls: [], error: null };
  expect(appearancesIn(said)).toEqual([]);
});

it("meets who had written what somebody passed on, by the account alone, and takes its words for nobody's", () => {
  expect(appearancesIn(user({ forwarded: { writer: anna } }))).toEqual([{ how: "wrote", who: anna }]);
  expect(appearancesIn(user({ forwarded: { name: "Anna" } }))).toEqual([]);
  // What the person says of it is their own word.
  expect(appearancesIn(user({ forwarded: { name: "Anna", note: TEXT } }))).toEqual([{ how: "named", contactId: ANNA }]);
});

it("has everybody that a call told of, and how", () => {
  const result: ItemContent = {
    _tag: "ToolResult",
    callId: CallId.make("call"),
    name: "pulls__read",
    text: TEXT,
    isError: false,
    people: [
      { ...anna, how: "given" },
      { ...anna, id: "8", how: "seen" },
    ],
  };
  expect(appearancesIn(result)).toEqual([
    { how: "given", who: anna },
    { how: "seen", who: { ...anna, id: "8" } },
  ]);
});
