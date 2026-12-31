import { CredentialRef } from "@loft/domain/Credential";
import * as Schema from "effect/Schema";

export const PLUGIN = "ntfy";
/** What the server's half tells of, and so the second word of the keys by which the app keeps it. */
export const TOPICS = { topic: "topic" } as const;

/** Where a person listens: a topic of a server of ntfy. */
export const Topic = Schema.Struct({
  /** With the topic at its end: `https://ntfy.sh/my-loft`. */
  address: Schema.String,
  /** A token of that server, for a topic that not everybody may write to. */
  credential: Schema.NullOr(CredentialRef),
});
export type Topic = typeof Topic.Type;

/** As the server of ntfy takes them. */
const NAME = /^[\w-]{1,64}$/;

/** The server, and the name of the topic there; nothing if the address has none. */
export function partsOf(address: string): { readonly server: string; readonly name: string } | undefined {
  const url = URL.parse(address.trim());
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return undefined;
  }
  const parts = url.pathname.split("/").filter((part) => part !== "");
  const name = parts.pop() ?? "";
  return NAME.test(name) ? { server: [url.origin, ...parts, ""].join("/"), name } : undefined;
}
