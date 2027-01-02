import * as JsonText from "@loft/utils/JsonText";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Yaml from "effect/encoding/Yaml";

import { fullNameOf } from "./api/discovery.ts";
import type { KindOf } from "./api/discovery.ts";

export const JsonObject = Schema.Record(Schema.String, Schema.Json);
export type JsonObject = typeof JsonObject.Type;

const Texts = Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.String)));
export const Owner = Schema.Struct({
  apiVersion: Schema.String,
  kind: Schema.String,
  name: Schema.String,
  controller: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
});

/** What all have in common that Loft goes by. */
export const Head = Schema.Struct({
  name: Schema.String,
  namespace: Schema.optionalKey(Schema.String),
  /** None of them is there for what is computed as it is asked for, such as metrics. */
  uid: Schema.optionalKey(Schema.String),
  resourceVersion: Schema.optionalKey(Schema.String),
  generation: Schema.optionalKey(Schema.Finite),
  creationTimestamp: Schema.optionalKey(Schema.NullOr(Schema.String)),
  deletionTimestamp: Schema.optionalKey(Schema.NullOr(Schema.String)),
  labels: Texts,
  annotations: Texts,
  ownerReferences: Schema.optionalKey(Schema.NullOr(Schema.Array(Owner))),
});
export type Head = typeof Head.Type;

/** As people write it. What YAML has no way for stays JSON. */
export const asYaml = (value: unknown): string => Result.getOrElse(Yaml.stringify(value), () => JsonText.of(value));

/** Names one in a cluster. */
export interface Ref {
  readonly kind: KindOf;
  /** Nothing for a kind that is in none. */
  readonly namespace: string | undefined;
  readonly name: string;
}

/** One as agents may see it: without values of Secrets, and without what only tools read. */
export interface KubeObject {
  readonly kind: KindOf;
  readonly head: Head;
  readonly raw: JsonObject;
  /** The values of a Secret, only to compare them. */
  readonly values: Redacted.Redacted<Readonly<Record<string, string>>> | undefined;
}

export const refOfObject = ({ kind, head: { name, namespace } }: KubeObject): Ref => ({ kind, namespace, name });

/** `shop/Deployment/web`, or `Node/mars` for one that is in no namespace. */
export const nameOf = ({ kind, namespace, name }: Ref): string =>
  [...(namespace === undefined ? [] : [namespace]), fullNameOf(kind), name].join("/");

export const isSecret = ({ group, kind }: Pick<KindOf, "group" | "kind">): boolean => group === "" && kind === "Secret";

/** `kubectl apply` writes all that it was given into it, and so the values of Secrets too. */
const LAST_APPLIED = "kubectl.kubernetes.io/last-applied-configuration";

const without = (one: JsonObject, ...keys: ReadonlyArray<string>): JsonObject =>
  Object.fromEntries(Object.entries(one).filter(([key]) => !keys.includes(key)));
export const objectIn = (one: JsonObject, key: string): JsonObject | undefined => {
  const value = one[key];
  return isObject(value) ? value : undefined;
};
const isObject = (value: unknown): value is JsonObject => Predicate.isObject(value) && !Array.isArray(value);

const bytesOf = (base64: string): number =>
  Math.max(0, Math.floor((base64.length * 3) / 4) - (base64.match(/=+$/)?.[0].length ?? 0));
export const hiddenValue = (base64: string, more = ""): string => `(${bytesOf(base64)} bytes, not shown${more})`;

const decodeHead = Schema.decodeUnknownOption(Head);
const asTexts = (one: JsonObject | undefined): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(one ?? {}).map(([key, value]) => [key, typeof value === "string" ? value : JsonText.of(value)]),
  );

/**
 * Takes one as a cluster answers it. All that Loft reads comes through here, so nothing behind it ever has the value of a
 * Secret. Nothing if it is none.
 */
export function takeObject(kind: KindOf, answered: JsonObject): KubeObject | undefined {
  const given = objectIn(answered, "metadata") ?? {};
  const annotations = objectIn(given, "annotations");
  const kept = annotations && without(annotations, LAST_APPLIED);
  const metadata = {
    ...without(given, "managedFields", "annotations"),
    ...(kept === undefined || Object.keys(kept).length === 0 ? {} : { annotations: kept }),
  };
  const head = Option.getOrUndefined(decodeHead(metadata));
  if (head === undefined) {
    return undefined;
  }
  // Those in a list leave out what they are.
  const raw = {
    apiVersion: kind.group === "" ? kind.version : `${kind.group}/${kind.version}`,
    kind: kind.kind,
    metadata,
    ...without(answered, "apiVersion", "kind", "metadata"),
  };
  if (!isSecret(kind)) {
    return { kind, head, raw, values: undefined };
  }
  const values = asTexts(objectIn(answered, "data"));
  return {
    kind,
    head,
    raw: {
      ...without(raw, "data", "stringData"),
      ...(Object.keys(values).length === 0
        ? {}
        : { data: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, hiddenValue(value)])) }),
    },
    values: Redacted.make(values),
  };
}
