import * as RpcSchema from "effect/rpc/RpcSchema";
import type * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { LoftRpcs } from "./LoftRpcs.ts";
import { SENT_AGAIN } from "./sentAgain.ts";
import type { SentAgain } from "./sentAgain.ts";

const KINDS: Readonly<Record<string, SentAgain | undefined>> = SENT_AGAIN;
// SAFETY: every request is made by `Rpc.make`, which sets the props; the types only hide them.
const all = [...LoftRpcs.requests.values()] as unknown as ReadonlyArray<Rpc.AnyWithProps>;
const tagsOf = (isSo: (rpc: Rpc.AnyWithProps) => boolean) =>
  all
    .filter(isSo)
    .map(({ _tag }) => _tag)
    .toSorted();
const said = (kind: SentAgain) =>
  Object.keys(KINDS)
    .filter((tag) => KINDS[tag] === kind)
    .toSorted();

it("says of each request, and of nothing else, what it means to send it again", () => {
  expect(Object.keys(KINDS).toSorted()).toEqual(tagsOf(() => true));
});

it("has an identity for all that is made once, and for nothing else", () => {
  expect(tagsOf(({ payloadSchema }) => "fields" in payloadSchema && "newId" in Object(payloadSchema.fields))).toEqual(
    said("once"),
  );
});

it("sends no stream again", () => {
  expect(tagsOf(({ successSchema }) => RpcSchema.isStreamSchema(successSchema))).toEqual(
    [...said("stream"), ...said("sight")].toSorted(),
  );
});

it("takes no answer from anybody for what is gone already", () => {
  // The app answers such a request itself, so there must be nothing to answer with.
  const gone = new Set(said("gone"));
  expect(tagsOf(({ _tag, successSchema }) => gone.has(_tag) && successSchema !== Schema.Void)).toEqual([]);
});
