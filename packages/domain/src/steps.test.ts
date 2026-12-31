import { expect, it } from "vite-plus/test";

import { CredentialRef } from "./Credential.ts";
import { addedUp, chainOf, credentialChain, stepsOf } from "./Permission.ts";
import type { Word } from "./Permission.ts";

it("goes from a tool to all of its set, and to all tools only if that is what asks", () => {
  const chain = chainOf({ kind: "tool.call", target: "tracker/close" }, { tool: "tracker/close", category: "write" });
  const own = [
    { _tag: "Tool", tool: "tracker/close" },
    { _tag: "Set", set: "tracker", category: "write" },
    { _tag: "Set", set: "tracker" },
  ] as const;
  expect(stepsOf(chain, own[0])).toEqual(own);
  const all = { _tag: "Tools", category: "write" } as const;
  expect(stepsOf(chain, all)).toEqual([...own, all]);
});

it("never goes from one credential to all of its store, unless that is what asks", () => {
  const chain = credentialChain(CredentialRef.make("loft/shop"));
  const [itself, store] = chain;
  expect(stepsOf(chain, itself)).toEqual([itself]);
  expect(store === undefined ? [] : stepsOf(chain, store)).toEqual([itself, store]);
});

const said = (word: Word) =>
  ({ word, by: { kind: "policy", name: word }, thing: { _tag: "Own", what: "bring" } }) as const;
it("adds up what several places say: any that allows does, unless one of them is hard", () => {
  expect(addedUp([said("ask"), said("allow")])?.word).toBe("allow");
  expect(addedUp([said("ask"), said("ask")])?.word).toBe("ask");
  expect(addedUp([said("allow"), said("always")])?.word).toBe("always");
  expect(addedUp([said("never"), said("always"), said("allow")])?.word).toBe("never");
  expect(addedUp([])).toBeUndefined();
});
