import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Yaml from "effect/encoding/Yaml";

import { refusal } from "./api/refusal.ts";
import type { Reached } from "./Clusters.ts";
import { kindOfManifest, refTo } from "./finding.ts";
import { isSecret, JsonObject, nameOf, objectIn } from "./object.ts";
import type { Ref } from "./object.ts";

const Manifest = Schema.Struct({
  apiVersion: Schema.NonEmptyString,
  kind: Schema.NonEmptyString,
  metadata: Schema.Struct({ name: Schema.NonEmptyString, namespace: Schema.optionalKey(Schema.NonEmptyString) }),
});
const decodeManifest = Schema.decodeUnknownOption(Manifest);
const isObject = Schema.is(JsonObject);

export interface Wanted {
  readonly ref: Ref;
  /** What is sent: without what only the cluster says. */
  readonly body: JsonObject;
}

const ONLY_ITS_OWN = new Set([
  "creationTimestamp",
  "generation",
  "managedFields",
  "resourceVersion",
  "selfLink",
  "uid",
]);
/** As `takeObject` writes a value that it hides. */
const PLACEHOLDER = /^\(\d+ bytes, not shown/;

const hasPlaceholder = (body: JsonObject): boolean =>
  ["data", "stringData"].some((key) =>
    Object.values(objectIn(body, key) ?? {}).some((value) => typeof value === "string" && PLACEHOLDER.test(value)),
  );

/** What is in a text of YAML with one manifest or more. */
export const wantedIn = Effect.fn("wantedIn")(function* (reached: Reached, text: string) {
  const parsed = Yaml.parseAll(text);
  if (Result.isFailure(parsed)) {
    return yield* refusal("Invalid", `\`manifests\` isn't YAML: ${parsed.failure.message}`);
  }
  const all = yield* Effect.forEach(
    parsed.success.filter((one) => one !== null && one !== undefined),
    Effect.fnUntraced(function* (one) {
      const named = decodeManifest(one);
      if (!isObject(one) || named._tag === "None") {
        return yield* refusal("Invalid", "Each manifest needs `apiVersion`, `kind` and `metadata.name`");
      }
      const { apiVersion, kind: word, metadata } = named.value;
      const kind = yield* kindOfManifest(reached, apiVersion, word);
      if (kind === undefined) {
        return yield* refusal(
          "Missing",
          `${reached.cluster.name} has no kind ${word} in ${apiVersion}. If its definition is new too, apply that first.`,
        );
      }
      const ref = yield* refTo(kind, metadata.name, metadata.namespace);
      const given = objectIn(one, "metadata") ?? {};
      const { status: _status, ...rest } = one;
      const body = {
        ...rest,
        metadata: Object.fromEntries(Object.entries(given).filter(([key]) => !ONLY_ITS_OWN.has(key))),
      };
      if (isSecret(kind) && hasPlaceholder(body)) {
        return yield* refusal(
          "Invalid",
          `${nameOf(ref)} has the sign for a value that isn't shown, in place of the value. Leave out the keys that stay as they are.`,
        );
      }
      return { ref, body } satisfies Wanted;
    }),
  );
  const names = all.map(({ ref }) => nameOf(ref));
  const twice = names.find((name, at) => names.indexOf(name) !== at);
  return all.length === 0
    ? yield* refusal("Invalid", "There is no manifest in `manifests`")
    : twice === undefined
      ? all
      : yield* refusal("Invalid", `${twice} is there twice`);
});
