import { Category } from "@loft/domain/Category";
import { TEMPLATE } from "@loft/domain/Equipment";
import type { Held } from "@loft/domain/Level";
import { chainOf, credentialChain, isAsStrict, toolChain } from "@loft/domain/Permission";
import type { Chain, Said, Saying, Thing } from "@loft/domain/Permission";
import * as JsonText from "@loft/utils/JsonText";
import * as Arr from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";

import type { Lowering } from "../threads/Ceilings.ts";
import { markOf } from "./callMark.ts";

export interface Authority {
  readonly levels: readonly [Held, ...ReadonlyArray<Held>];
  readonly rules: ReadonlyArray<Saying>;
  readonly hear: (chain: Chain, usual?: ReadonlyArray<Saying>) => Said;
  readonly given: ReadonlySet<string>;
}

/** Test both an exception itself and the wider rules which would otherwise decide it. */
const chains = (thing: Thing): ReadonlyArray<Chain> => {
  switch (thing._tag) {
    case "Own":
      if (thing.what === "bring" && thing.target?.startsWith(`${TEMPLATE}/`)) {
        return [chainOf({ kind: "environment.create", target: thing.target.slice(TEMPLATE.length + 1) })];
      }
      return [[thing, { _tag: "Own", what: thing.what }]];
    case "Equipment":
      return [[thing, { _tag: "Own", what: "bring" }]];
    case "Credential":
      return [
        [
          thing,
          ...credentialChain(thing.ref),
          ...(thing.role === undefined ? [] : [{ _tag: "Own", what: "credentials.use", target: thing.role } as const]),
          { _tag: "Own", what: "credentials.use" },
        ],
      ];
    case "Tool":
      return Category.literals.map((category) => [thing, ...toolChain(thing.tool, category)]);
    case "Set":
      return Category.literals.map((category) => [
        { _tag: "Set", set: thing.set, category },
        { _tag: "Set", set: thing.set },
        { _tag: "Tools", category },
      ]);
    case "Tools":
      return [[thing]];
  }
};

export const escalationOf = (sender: Authority, recipient: Authority): Lowering | undefined => {
  const rules = [...sender.rules, ...recipient.rules];
  const things = Arr.dedupe(
    rules.flatMap(({ lines, asks = [] }) =>
      lines.map(({ thing }) => thing).concat(asks.map((tool): Thing => ({ _tag: "Tool", tool }))),
    ),
  );
  const further = things.some((thing) =>
    chains(thing).some((chain) => {
      const broader = (usual: ReadonlyArray<Saying>) =>
        !isAsStrict(recipient.hear(chain, usual).word, sender.hear(chain, usual).word);
      if (broader([])) {
        return true;
      }
      if (thing._tag !== "Tool" && thing._tag !== "Tools" && thing._tag !== "Set") {
        return false;
      }
      // A plugin can override the default for its category, not an explicit policy.
      return (["allow", "ask"] as const).some((word) =>
        broader([{ by: { kind: "usual", name: "" }, lines: [{ thing: chain[0], word }] }]),
      );
    }),
  );
  if (!further && [...recipient.given].every((ref) => sender.given.has(ref))) {
    return undefined;
  }
  return { from: recipient.levels[0].name, to: Arr.dedupe(sender.levels.map(({ name }) => name)) };
};

/** No names of credentials or private rules go on the card. */
export const fingerprintOf = (value: unknown) =>
  markOf("thread.escalate", JsonText.of(value)).pipe(
    Effect.flatMap(Effect.fromNullishOr),
    Effect.orDie,
    Effect.provide(Digest.layerWebCrypto),
  );
