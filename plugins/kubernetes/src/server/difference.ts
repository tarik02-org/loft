import { createTwoFilesPatch } from "diff";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { asYaml, hiddenValue, isSecret, objectIn } from "./object.ts";
import type { JsonObject, KubeObject } from "./object.ts";

const VOLATILE = new Set(["creationTimestamp", "generation", "resourceVersion", "selfLink", "uid"]);

/** What somebody has set there, without what the cluster keeps of it. */
const settingsOf = ({ raw }: KubeObject): JsonObject => {
  const { status: _status, ...rest } = raw;
  return {
    ...rest,
    metadata: Object.fromEntries(Object.entries(objectIn(raw, "metadata") ?? {}).filter(([key]) => !VOLATILE.has(key))),
  };
};

/** That of a Secret says which values are others now, and none of them. */
const shownOf = (object: KubeObject, other: KubeObject | undefined): string => {
  const settings = settingsOf(object);
  if (object.values === undefined) {
    return asYaml(settings);
  }
  const before = other?.values === undefined ? {} : Redacted.value(other.values);
  const data = Object.entries(Redacted.value(object.values)).map(([key, value]) => [
    key,
    hiddenValue(value, other !== undefined && Object.hasOwn(before, key) && before[key] !== value ? ", changed" : ""),
  ]);
  return asYaml({ ...settings, ...(data.length === 0 ? {} : { data: Object.fromEntries(data) }) });
};

const ended = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);

export interface Difference {
  /** As Git writes one; empty where nothing changes. */
  readonly patch: string;
  /** Of how it was before, without what its controllers say of it. */
  readonly mark: string;
}

/** What a mark is made of. That of a Secret has none of its values, which somebody could guess by it. */
const markedBy = (object: KubeObject): string =>
  isSecret(object.kind) ? `${object.head.uid} ${object.head.resourceVersion}` : asYaml(settingsOf(object));

export const makeDifferences = Effect.map(Digest.Digest, (digest) => {
  const markOf = (object: KubeObject | undefined) =>
    object === undefined
      ? Effect.succeed("0".repeat(12))
      : Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(markedBy(object))), (bytes) =>
          Hex.encode(bytes).slice(0, 12),
        );
  return {
    markOf,
    /** What a change comes to. With the marks in it, it is another text if anything was changed meanwhile. */
    between: Effect.fn("between")(function* (
      name: string,
      before: KubeObject | undefined,
      after: KubeObject,
    ): Effect.fn.Return<Difference> {
      const [old, now] = [before === undefined ? "" : shownOf(before, undefined), shownOf(after, before)];
      const mark = yield* markOf(before);
      if (old === now) {
        return { patch: "", mark };
      }
      const [from, to] = [before === undefined ? "/dev/null" : `a/${name}`, `b/${name}`];
      const patch = createTwoFilesPatch(from, to, ended(old), ended(now), undefined, undefined, { context: 3 });
      return {
        mark,
        patch: [
          `diff --git a/${name} b/${name}`,
          ...(before === undefined ? ["new file mode 100644"] : []),
          `index ${mark}..${yield* afterMark(digest, now)}${before === undefined ? "" : " 100644"}`,
          patch.slice(patch.indexOf("--- ")).trimEnd(),
        ].join("\n"),
      };
    }),
  };
});
export type Differences = Effect.Success<typeof makeDifferences>;

/** Of what is shown, so it has no value of a Secret either. */
const afterMark = (digest: Digest.Digest["Service"], shown: string) =>
  Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(shown)), (bytes) => Hex.encode(bytes).slice(0, 12));
