import { isPublicAddress } from "@loft/domain/networks";
import type { FetchLike } from "@modelcontextprotocol/client";
import * as Effect from "effect/Effect";
import type * as Dns from "effect/net/Dns";

import type { PrivateHosts } from "./addresses.ts";
import { bare, blocked, checkHosts, publicAddresses } from "./addresses.ts";
import { McpUnreachable } from "./McpError.ts";
import { toSdk } from "./sdk.ts";

const redirects = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;

const networkError = () => new McpUnreachable({ reason: { _tag: "Network" }, detail: "fetch failed" });

export const makeBunFetch = Effect.fnUntraced(function* (privateHosts: PrivateHosts, nativeFetch: FetchLike) {
  const check = checkHosts(privateHosts);
  const run = toSdk(yield* Effect.context<Dns.Dns>());
  const closed = yield* Effect.abortSignal;

  const destination = Effect.fnUntraced(function* (url: URL) {
    const host = bare(url.hostname);
    const route = check(host, url.protocol);
    if (route === "Direct") {
      return { target: url, tls: undefined };
    }
    if (route !== "Resolve") {
      return yield* route;
    }
    const [open] = yield* publicAddresses(host).pipe(Effect.catchTag("DnsError", networkError));
    if (open === undefined) {
      return yield* blocked(host);
    }
    // Bun dials the literal IP; Host and serverName keep the origin and its certificate check.
    const target = new URL(url);
    target.hostname = open.family === 6 ? `[${open.address}]` : open.address;
    if (!isPublicAddress(bare(target.hostname))) {
      return yield* blocked(host);
    }
    return { target, tls: { serverName: host } };
  });

  const ask = Effect.fnUntraced(function* (input: string | URL, init: RequestInit | undefined, signal: AbortSignal) {
    let url = URL.parse(String(input));
    let method = init?.method?.toUpperCase() ?? "GET";
    let body = init?.body;
    const headers = new Headers(init?.headers);
    for (let hop = 0; ; hop += 1) {
      if (url === null || url.username || url.password || (url.protocol !== "https:" && url.protocol !== "http:")) {
        return yield* new McpUnreachable({
          reason: { _tag: "Blocked" },
          detail: "expected an HTTP or HTTPS address without credentials",
        });
      }
      const { target, tls } = yield* destination(url);
      headers.set("host", url.host);
      const options = {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
        signal,
        proxy: false,
        timeout: false,
        redirect: "manual",
        ...(tls === undefined ? {} : { tls }),
      } as const;
      const response = yield* Effect.tryPromise({ try: () => nativeFetch(target, options), catch: networkError });
      const location = response.headers.get("location");
      if (
        !redirects.has(response.status) ||
        init?.redirect === "manual" ||
        (location === null && init?.redirect !== "error")
      ) {
        return response;
      }
      const stream = response.body;
      if (stream !== null) {
        yield* Effect.tryPromise({ try: () => stream.cancel(), catch: networkError });
      }
      if (init?.redirect === "error" || hop >= MAX_REDIRECTS || location === null) {
        return yield* networkError();
      }
      const next = URL.parse(location, url);
      if (next?.origin !== url.origin) {
        headers.delete("authorization");
        headers.delete("proxy-authorization");
        headers.delete("cookie");
      }
      if (
        ((response.status === 301 || response.status === 302) && method === "POST") ||
        (response.status === 303 && method !== "GET" && method !== "HEAD")
      ) {
        method = "GET";
        body = undefined;
        for (const name of [
          "content-encoding",
          "content-language",
          "content-location",
          "content-type",
          "content-length",
        ]) {
          headers.delete(name);
        }
      }
      url = next;
    }
  });
  const fetch: FetchLike = (url, init) => {
    const signal = init?.signal ? AbortSignal.any([closed, init.signal]) : closed;
    return run(ask(url, init, signal), signal);
  };
  return fetch;
});
