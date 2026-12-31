import * as Schema from "effect/Schema";

// How a browser comes back from the page of somebody else on which a person signs in.

/** Where it is sent back to, after Loft's own address: from services, and from MCP servers. */
export const CALLBACKS = { service: "/api/connections/callback", mcp: "/api/mcp/callback" } as const;
export type SignInKind = keyof typeof CALLBACKS;
export const isWayBack = (path: string): boolean =>
  Object.values(CALLBACKS).some((callback) => path.startsWith(`${callback}?`));

/** A page to sign in on that is open beside the app, or that a person has to open there. */
export interface OpenSignIn {
  readonly kind: SignInKind;
  readonly page: string;
  /** Whether it was opened by itself and leads back, unless something is in the way. */
  readonly leadsBack: boolean;
}

/** Of who starts one: the page opens in the system's browser, and this is the desktop app, which a link leads back to. */
export const fromShell = { fromShell: Schema.optionalKey(Schema.Boolean) };

/** All that OAuth adds to that address. Whatever else is in one is nobody's word. */
const CAME = ["code", "state", "error", "iss"] as const;

/** What an address has of it, as the search of another one; nothing if nobody comes back with that. */
export function cameBackWith(search: URLSearchParams): string | undefined {
  const came = new URLSearchParams();
  for (const name of CAME) {
    const value = search.get(name);
    if (value !== null) {
      came.set(name, value);
    }
  }
  return came.has("state") && (came.has("code") || came.has("error")) ? came.toString() : undefined;
}

/** The same of an address as a person copies it from their browser. */
export const cameBackIn = (address: string): string | undefined =>
  cameBackWith(URL.parse(address.trim())?.searchParams ?? new URLSearchParams());

export const wayBackIn = (kind: SignInKind, address: string): string | undefined => {
  const came = cameBackIn(address);
  return came === undefined ? undefined : `${CALLBACKS[kind]}?${came}`;
};
