import { evidentSecretIn } from "@loft/domain/evidentSecret";
import type { EvidentSecret } from "@loft/domain/evidentSecret";
import { isList, isObject } from "@loft/domain/itemParts";
import type * as Schema from "effect/Schema";

type Document = Schema.JsonObject;

/** The first secret that is evidently in what somebody wrote. */
export function pastedSecret(node: Schema.Json | null | undefined): EvidentSecret | undefined {
  if (node === null || node === undefined || !isObject(node)) {
    return undefined;
  }
  const { text, content } = node;
  if (typeof text === "string") {
    return evidentSecretIn(text);
  }
  for (const inside of content !== undefined && isList(content) ? content : []) {
    const found = pastedSecret(inside);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** The same with the name of the secret wherever it stood. */
export function withoutSecret(document: Document, secret: string, name: string): Document {
  const read = (node: Schema.Json): Schema.Json => {
    if (!isObject(node)) {
      return node;
    }
    const { text, content } = node;
    return typeof text === "string"
      ? Object.assign({}, node, { text: text.replaceAll(secret, name) })
      : content !== undefined && isList(content)
        ? Object.assign({}, node, { content: content.map(read) })
        : node;
  };
  const written = read(document);
  return isObject(written) ? written : document;
}
