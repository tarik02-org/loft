import { isAddress, isPrivateAddress, isThisMachine } from "@loft/domain/networks";
import * as Schema from "effect/Schema";

/** Names that nobody can own on the internet. Others, such as `.lan`, only happen to be unused there. */
const isPrivateName = (host: string): boolean => !host.includes(".") || /\.(?:local|internal|home\.arpa)$/.test(host);

const isPrivate = (host: string): boolean => (isAddress(host) ? isPrivateAddress(host) : isPrivateName(host));

/** How safe the way to a page is; nothing if the shell does not go there. A `URL` has its host in one way of writing. */
export function wayTo({ protocol, hostname }: URL): "encrypted" | "thisMachine" | "plain" | undefined {
  if (protocol === "https:") {
    return "encrypted";
  }
  if (protocol !== "http:") {
    return undefined;
  }
  if (isThisMachine(hostname)) {
    return "thisMachine";
  }
  return isPrivate(hostname) ? "plain" : undefined;
}

type Address =
  | { readonly _tag: "Server"; readonly origin: Server; readonly isPlain: boolean }
  /** Over the internet without encryption. */
  | { readonly _tag: "Exposed"; readonly secure: string }
  | { readonly _tag: "Unreadable" };

/** What a person means by the address of a server. Without a scheme it is http only where nobody has certificates. */
export function readAddress(written: string): Address {
  const text = written.trim();
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
  const bare = URL.parse(hasScheme ? text : `http://${text}`);
  if (bare === null || bare.hostname === "" || bare.username !== "" || bare.password !== "") {
    return { _tag: "Unreadable" };
  }
  const usesHttp = hasScheme || isThisMachine(bare.hostname) || isPrivateAddress(bare.hostname);
  // Not from `bare`, which has lost the port 443 or 80 of the other scheme.
  const url = usesHttp ? bare : new URL(`https://${text}`);
  const way = wayTo(url);
  if (way === undefined) {
    return url.protocol === "http:" ? { _tag: "Exposed", secure: `https://${url.host}` } : { _tag: "Unreadable" };
  }
  // SAFETY: this is what decides which address is one.
  return { _tag: "Server", origin: url.origin as Server, isPlain: way === "plain" };
}

/** Whether it is the address of a server as `readAddress` tells it. */
export function isServer(origin: string): boolean {
  const address = readAddress(origin);
  return address._tag === "Server" && address.origin === origin;
}

/** The origin of a server. What a page may do goes by it, so it must not be mixed up with an address. */
export const Server = Schema.String.check(Schema.makeFilter(isServer)).pipe(Schema.brand("ServerOrigin"));
export type Server = typeof Server.Type;
