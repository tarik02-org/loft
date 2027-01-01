import { Rejected } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { MCP_PATH, OWN_PATH } from "./ProgramSignIns.ts";

const Program = Schema.fromJsonString(
  Schema.Struct({ name: Schema.String, redirectUris: Schema.Array(Schema.String) }),
);
export const encodeProgram = Schema.encodeEffect(Program);
export const decodeProgram = Schema.decodeUnknownEffect(Program);

const LOCAL = new Set(["127.0.0.1", "[::1]", "localhost"]);
/** What a browser, the system or Loft itself opens, in the place of an app that waits for the answer. */
const NEVER = new Set(
  [
    ["about", "blob", "data", "file", "filesystem", "ftp", "javascript", "resource", "vbscript", "view-source"],
    ["ws", "wss", "chrome", "chrome-extension", "chrome-untrusted", "devtools", "edge", "moz-extension", "intent"],
    ["mailto", "tel", "callto", "sms", "smsto", "mms", "sip", "sips", "facetime", "facetime-audio", "geo", "maps"],
    ["afp", "nfs", "smb", "ldap", "ldaps", "rdp", "vnc", "ssh", "sftp", "telnet", "help", "shell", "search-ms"],
    ["loft", "itms", "itms-apps", "itms-services", "market", "webcal", "feed", "magnet"],
  ].flatMap((schemes) => schemes.map((scheme) => `${scheme}:`)),
);
/** Without a host behind it, what comes after a scheme may be anything that whoever knows the scheme does. */
const WITH_HOST = /^[a-z][a-z\d+.-]*:\/\/[^/?#]/i;
/** But for a scheme that is a domain turned around, with a path behind one slash: RFC 8252, 7.1. */
const OF_DOMAIN = /^[a-z][a-z\d+-]*\.[a-z\d+.-]*:\/(?!\/)/i;
/** Those by which Windows and macOS open their own settings and tools. */
const OF_SYSTEM = /^(?:ms-|x-apple)/;

/**
 * Over HTTPS, to a program on the person's own machine, or to an app that has a scheme of its own, such as `cursor:`.
 * Any app can claim such a scheme: the page of consent says so, and the code is of no use without its verifier.
 */
export function mayLeadTo(address: string): boolean {
  if (address.length > 2000 || !URL.canParse(address) || /[\s#\\]/.test(address)) {
    return false;
  }
  const { protocol, hostname, username, password } = new URL(address);
  const isPlaced = OF_DOMAIN.test(address) || (hostname !== "" && WITH_HOST.test(address));
  if (username !== "" || password !== "" || !isPlaced) {
    return false;
  }
  return protocol === "http:" ? LOCAL.has(hostname) : !NEVER.has(protocol) && !OF_SYSTEM.test(protocol);
}

export const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

/** SHA-256 in Base64url, and a verifier as long as the protocol wants it. */
const CHALLENGE = /^[\w-]{43}$/;
export const VERIFIER = /^[\w.~-]{43,128}$/;

export const backTo = (redirectUri: string, state: string | null, origin: string, answer: Record<string, string>) => {
  const address = new URL(redirectUri);
  // Beside what is there already, which is a part of what was registered.
  for (const [name, value] of Object.entries({ ...answer, ...(state === null ? {} : { state }), iss: origin })) {
    address.searchParams.set(name, value);
  }
  return address.href;
};

/**
 * What an address of a program asks for. What is wrong with it is told to the person, and the browser goes nowhere:
 * anybody can register an address, so otherwise a link to Loft would lead wherever somebody wants.
 */
export const readRequest = Effect.fnUntraced(function* (
  text: string,
  origin: string,
  programOf: (id: string) => Effect.Effect<typeof Program.Type | undefined>,
) {
  const asked = new URLSearchParams(text);
  const names = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "resource"];
  if ([...names, "state", "scope"].some((name) => asked.getAll(name).length > 1)) {
    return yield* invalid("The app sent the same parameter twice.");
  }
  const [clientId = "", redirectUri = "", responseType, challenge = "", method, resource] = names.map(
    (name) => asked.get(name) ?? undefined,
  );
  const program = yield* programOf(clientId);
  if (program === undefined) {
    return yield* invalid("Loft doesn't know this app. Start the sign-in again in the app.");
  }
  // To the letter: whoever may change a part of it gets the code.
  if (!program.redirectUris.includes(redirectUri)) {
    return yield* invalid("The app asked Loft to answer to an address it hasn't registered.");
  }
  if (responseType !== "code" || method !== "S256" || !CHALLENGE.test(challenge)) {
    return yield* invalid("The app uses a way to sign in that Loft doesn't support.");
  }
  const isOwn = resource === `${origin}${OWN_PATH}`;
  if (!isOwn && resource !== `${origin}${MCP_PATH}`) {
    return yield* invalid(`The app asked for a different server. This one is ${origin}${MCP_PATH}.`);
  }
  // It reaches everything, so nothing on another machine gets it by this way.
  const back = new URL(redirectUri);
  if (isOwn && !(back.protocol === "http:" && LOCAL.has(back.hostname))) {
    return yield* invalid("Only an app on the same computer as this browser can ask for that.");
  }
  return { clientId, redirectUri, challenge, resource, state: asked.get("state"), program, isOwn };
});
