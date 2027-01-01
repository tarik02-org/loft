import * as Effect from "effect/Effect";
import * as Dns from "effect/net/Dns";
import * as NetAddress from "effect/net/NetAddress";
import { expect, it } from "@effect/vitest";

import { makeBunFetch } from "./bunFetch.ts";
import { fromSdk } from "./sdk.ts";

it.live("pins the public address without changing the TLS name and checks a relative redirect anew", () =>
  Effect.gen(function* () {
    let first = true;
    const dns = Dns.make({
      lookup: () => {
        const addresses = first
          ? [NetAddress.ipv4Loopback, NetAddress.ipFromStringUnsafe("2606:4700:4700::1111")]
          : [NetAddress.ipv4Loopback];
        first = false;
        return Effect.succeed(addresses);
      },
    });
    const requests: Array<unknown> = [];
    const ask = yield* makeBunFetch([], (url, init) => {
      requests.push({ url: String(url), host: new Headers(init?.headers).get("host"), init });
      return Promise.resolve(new Response(null, { status: 307, headers: { location: "/again" } }));
    }).pipe(Effect.provideService(Dns.Dns, dns));
    const result = yield* Effect.flip(fromSdk(() => ask("https://mcp.example:8443/path?q=1")));
    expect(result).toMatchObject({ _tag: "McpUnreachable", reason: { _tag: "Blocked" } });
    expect(requests).toMatchObject([
      {
        url: "https://[2606:4700:4700::1111]:8443/path?q=1",
        host: "mcp.example:8443",
        init: { tls: { serverName: "mcp.example" }, proxy: false, redirect: "manual" },
      },
    ]);
  }),
);

it.live("keeps credentials on the original origin and leaves a redirect without a location alone", () =>
  Effect.gen(function* () {
    const requests: Array<unknown> = [];
    const ask = yield* makeBunFetch("all", (url, init) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url: String(url),
        method: init?.method,
        body: init?.body,
        authorization: headers.get("authorization"),
        type: headers.get("content-type"),
      });
      return Promise.resolve(
        requests.length === 1 ? Response.redirect("https://other.example/", 303) : new Response(null, { status: 302 }),
      );
    }).pipe(Effect.provideService(Dns.Dns, Dns.make({ lookup: () => Effect.succeed([]) })));
    const result = yield* fromSdk(() =>
      ask("https://first.example/", {
        method: "POST",
        body: "input",
        headers: { authorization: "test", "content-type": "text/plain" },
      }),
    );
    expect(result.status).toBe(302);
    expect(requests).toEqual([
      { url: "https://first.example/", method: "POST", body: "input", authorization: "test", type: "text/plain" },
      { url: "https://other.example/", method: "GET", body: undefined, authorization: null, type: null },
    ]);
  }),
);
