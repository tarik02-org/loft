import { levelNamed } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";
import { BASICS } from "@loft/domain/Permission";
import type { Line, Saying, Word } from "@loft/domain/Permission";
import { expect, it } from "@effect/vitest";

import { projectRefusal } from "./projectRefusal.ts";

const saying = (kind: Saying["by"]["kind"], word: Word, target?: string): Saying => {
  const line: Line = { thing: { _tag: "Own", what: "projects", ...(target === undefined ? {} : { target }) }, word };
  return { by: { kind, name: kind }, lines: [line] };
};
const refused = (level: LevelId, said: { readonly policy?: Saying; readonly hand?: Saying } = {}) =>
  projectRefusal("Harbour", {
    policies: [[BASICS], said.policy === undefined ? [] : [said.policy]],
    byHand: said.hand === undefined ? [] : [said.hand],
    levels: [levelNamed([], level)],
  })?.message;

const NEVER = expect.stringContaining("does not allow");
const ASKS = expect.stringContaining("wants to be asked");

it.each(["ask", "colleague", "work", "full"] as const)("is none where only Loft or the level %s asks", (level) => {
  expect(refused(level)).toBeUndefined();
});

it("is there where anybody says never", () => {
  expect(refused("read")).toEqual(NEVER);
  expect(refused("full", { policy: saying("policy", "never") })).toEqual(NEVER);
  expect(refused("full", { hand: saying("hand", "never") })).toEqual(NEVER);
  expect(refused("full", { policy: saying("policy", "never", "Harbour") })).toEqual(NEVER);
  expect(refused("full", { policy: saying("policy", "never", "Vault") })).toBeUndefined();
});

it("is there where a policy has the person asked, unless the level allows it by itself", () => {
  const policy = saying("policy", "ask");
  expect(refused("work", { policy })).toEqual(ASKS);
  // That it asks more does not make it go further.
  expect(refused("ask", { policy })).toEqual(ASKS);
  expect(refused("full", { policy })).toBeUndefined();
  expect(refused("full", { policy: saying("policy", "always") })).toEqual(ASKS);
  expect(refused("work", { policy: saying("policy", "allow") })).toBeUndefined();
});
