import { createTwoFilesPatch } from "diff";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { asYaml, hiddenValue, isSecret, settingsIn } from "./object.ts";
import type { KubeObject } from "./object.ts";

/** That of a Secret says which values are others now, and none of them. */
const shownOf = (object: KubeObject, other: KubeObject | undefined): string => {
  const settings = settingsIn(object.raw);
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

/** What the mark of how it was before is made of, without what its controllers say of it. That of a Secret has none of its values, which somebody could guess by it. */
const markedBy = (object: KubeObject): string =>
  isSecret(object.kind) ? `${object.head.uid} ${object.head.resourceVersion}` : asYaml(settingsIn(object.raw));

const NO_MARK = "0".repeat(12);

export const makeDifferences = Effect.fn("makeDifferences")(function* () {
  const digest = yield* Digest.Digest;
  const markOf = (text: string) =>
    Effect.map(digest.digestHex(Digest.sha256, new TextEncoder().encode(text)), (hex) => hex.slice(0, NO_MARK.length));

  /**
   * What a change comes to, as Git writes one; nothing where nothing changes. With the marks in it, it is another text if
   * anything was changed meanwhile.
   */
  const between = Effect.fn("Differences.between")(function* (
    name: string,
    before: KubeObject | undefined,
    after: KubeObject,
  ): Effect.fn.Return<string | undefined> {
    const [old, now] = [before === undefined ? "" : shownOf(before, undefined), shownOf(after, before)];
    if (old === now) {
      return undefined;
    }
    const marks = `${before === undefined ? NO_MARK : yield* markOf(markedBy(before))}..${yield* markOf(now)}`;
    const from = before === undefined ? "/dev/null" : `a/${name}`;
    const patch = createTwoFilesPatch(from, `b/${name}`, ended(old), ended(now), undefined, undefined, { context: 3 });
    return [
      `diff --git a/${name} b/${name}`,
      ...(before === undefined ? ["new file mode 100644", `index ${marks}`] : [`index ${marks} 100644`]),
      patch.slice(patch.indexOf("--- ")).trimEnd(),
    ].join("\n");
  });

  return { between };
});
export type Differences = Effect.Success<ReturnType<typeof makeDifferences>>;
