import type { LookupAddress, LookupOptions } from "node:dns";

import * as NodeDns from "@effect/platform-node/NodeDns";
import { isAddress, isPublicAddress } from "@loft/domain/networks";
import type { FetchLike } from "@modelcontextprotocol/client";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Dns from "effect/net/Dns";
import * as NetAddress from "effect/net/NetAddress";
import type { Response as UndiciResponse } from "undici";
import { Agent, buildConnector, fetch as undiciFetch } from "undici";

import { McpProtocolBroken, McpUnreachable } from "./McpError.ts";
import { Carried } from "./sdk.ts";

/**
 * Names or addresses of hosts that may be in a private network, or speak without TLS; all others must be public. `all`
 * is for a server the person trusts to know their network, such as one at home that signs in at another machine there.
 */
export type PrivateHosts = ReadonlyArray<string> | "all";

interface FetchOptions {
  readonly privateHosts: PrivateHosts;
  readonly maxBytesOf: MaxBytesOf;
}
/** The most bytes of the answer to a request with this body, or of one event if the answer is a stream. */
type MaxBytesOf = (body: string | undefined) => number;

const blocked = (host: string) =>
  new Carried({
    error: new McpUnreachable({ reason: { _tag: "Blocked" }, detail: `${host} is not a public address` }),
  });

const bare = (host: string): string => host.replace(/^\[|\]$/g, "").toLowerCase();

type Lookup = (
  host: string,
  options: LookupOptions,
  done: (error: Error | null, address: string | Array<LookupAddress>, family?: number) => void,
) => void;

/** The addresses of a name that anybody can reach, as the system finds them. */
const publicAddresses = Effect.fnUntraced(function* (host: string, family?: NetAddress.IpFamily) {
  const found = yield* (yield* Dns.Dns).lookup(host, family === undefined ? {} : { family });
  return found
    .map((address) => ({ address: NetAddress.formatIp(address), family: NetAddress.isIpv4Address(address) ? 4 : 6 }))
    .filter(({ address }) => isPublicAddress(address));
});

const FAMILIES = new Map<LookupOptions["family"], NetAddress.IpFamily>([
  [4, "IPv4"],
  ["IPv4", "IPv4"],
  [6, "IPv6"],
  ["IPv6", "IPv6"],
]);

/** Finds addresses for a connection that is about to be opened: it goes to one of these, and to no other. */
const makePublicLookup = Effect.fn("makePublicLookup")(function* () {
  const run = yield* FiberSet.makeRuntime<Dns.Dns>();
  return ((host, options, done) => {
    run(
      Effect.match(publicAddresses(host, FAMILIES.get(options.family)), {
        onFailure: (error) => done(error, []),
        onSuccess: (open) => {
          const [first] = open;
          if (first === undefined) {
            done(blocked(host), []);
          } else if (options.all === true) {
            done(null, open);
          } else {
            done(null, first.address, first.family);
          }
        },
      }),
    );
  }) satisfies Lookup;
});

/**
 * Checks each address right where a connection to it is opened. A check of the URL beforehand would miss redirects, and
 * names that lead elsewhere when they are asked for again.
 */
const makeAgent = (privateHosts: PrivateHosts, publicLookup: Lookup): Agent => {
  const known = new Set(privateHosts === "all" ? [] : privateHosts.map(bare));
  const connect = buildConnector({});
  const connectPublic = buildConnector({ lookup: publicLookup });
  return new Agent({
    // How long an answer may take is said for each request, and a stream of events is silent for as long as it likes.
    headersTimeout: 0,
    bodyTimeout: 0,
    connect: (options, done) => {
      const host = bare(options.hostname);
      if (privateHosts === "all" || known.has(host)) {
        connect(options, done);
      } else if (options.protocol !== "https:") {
        done(
          new Carried({
            error: new McpUnreachable({ reason: { _tag: "Blocked" }, detail: `${host} is not reached with https` }),
          }),
          null,
        );
      } else if (isAddress(host) && !isPublicAddress(host)) {
        done(blocked(host), null);
      } else {
        connectPublic(options, done);
      }
    },
  });
};

/** Whether others can reach a page of ours, such as the document that says who we are. */
export const isPublicOrigin = Effect.fn("isPublicOrigin")(function* (origin: string) {
  const { protocol, hostname } = new URL(origin);
  if (protocol !== "https:") {
    return false;
  }
  const host = bare(hostname);
  return !isAddress(host)
    ? yield* publicAddresses(host).pipe(Effect.match({ onFailure: () => false, onSuccess: (open) => open.length > 0 }))
    : isPublicAddress(host);
}, Effect.provide(NodeDns.layer));

const LINE_FEED = 10;
const CARRIAGE_RETURN = 13;

/** Ends a body that grows past the limit. A stream of events may go on for ever, but each event has to end. */
const limited = (maxBytes: number, isEvents: boolean): TransformStream<Uint8Array, Uint8Array> => {
  let size = 0;
  let largest = 0;
  let isLineEmpty = false;
  return new TransformStream({
    transform: (chunk, controller) => {
      if (isEvents) {
        for (const byte of chunk) {
          size += 1;
          if (byte === LINE_FEED) {
            largest = Math.max(largest, size);
            size = isLineEmpty ? 0 : size;
            isLineEmpty = true;
          } else if (byte !== CARRIAGE_RETURN) {
            isLineEmpty = false;
          }
        }
      } else {
        size += chunk.length;
      }
      if (Math.max(largest, size) > maxBytes) {
        controller.error(
          new Carried({
            error: new McpProtocolBroken({ reason: "TooLarge", detail: `an answer is over ${maxBytes} bytes` }),
          }),
        );
      } else {
        controller.enqueue(chunk);
      }
    },
  });
};

const bodyOf = (init: RequestInit | undefined): string | undefined =>
  typeof init?.body === "string" || init?.body instanceof URLSearchParams ? init.body.toString() : undefined;

type Ask = (...args: Parameters<FetchLike>) => Promise<Response | UndiciResponse>;

/** Another `fetch`, whose answers end where they grow past the limit. */
export const limitedFetch =
  (ask: Ask, maxBytesOf: MaxBytesOf): FetchLike =>
  (url, init) =>
    ask(url, init).then(({ body, status, statusText, headers }) => {
      const isEvents = headers.get("content-type")?.toLowerCase().startsWith("text/event-stream") === true;
      // The SDK compares with the global `Response`, which is another class than undici's.
      return new Response(body?.pipeThrough(limited(maxBytesOf(bodyOf(init)), isEvents)) ?? null, {
        status,
        statusText,
        headers: [...headers],
      });
    });

/** A `fetch` for the SDK that a hostile server cannot lead into the private network, or flood. */
export const makeGuardedFetch = Effect.fn("makeGuardedFetch")(function* (options: FetchOptions) {
  const publicLookup = yield* makePublicLookup();
  const agent = yield* Effect.acquireRelease(
    Effect.sync(() => makeAgent(options.privateHosts, publicLookup)),
    (open) => Effect.promise(() => open.destroy()),
  );
  const ask: Ask = (url, init) => {
    const sent = init?.body instanceof Uint8Array ? init.body : bodyOf(init);
    return undiciFetch(url, {
      dispatcher: agent,
      method: init?.method ?? "GET",
      headers: [...new Headers(init?.headers)],
      redirect: init?.redirect ?? "follow",
      ...(sent === undefined ? {} : { body: sent }),
      ...(init?.signal instanceof AbortSignal ? { signal: init.signal } : {}),
    });
  };
  return limitedFetch(ask, options.maxBytesOf);
}, Effect.provide(NodeDns.layer));
