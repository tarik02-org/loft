import { serve } from "@loft/mcp/testing/servers";
import { makeWorkshop } from "@loft/mcp/testing/workshop";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Socket from "effect/socket/Socket";

import { PIXEL } from "@loft/domain/testing/pixel";
import { makeDevTools } from "./apertureDevTools.ts";
import { EPOCH, makeSessions, Proxy, shown } from "./apertureSessions.ts";
import { attach, visit } from "./apertureTunnel.ts";

export const APERTURE_TOKEN = "apc_for-tests";
export const TICKET = "a-ticket";

const refusal = (status: number, code: string, message: string, details: object = {}) =>
  Response.json({ error: { code, message, details } }, { status });

/** What a request brings, as a schema has it. Another one is a fault of the client under test. */
const bodyOf = <A>(schema: Schema.Codec<A, unknown>) => {
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(schema));
  return (request: Request) =>
    Effect.map(
      Effect.promise(() => request.text()),
      decode,
    );
};
const createdOf = bodyOf(
  Schema.Struct({
    label: Schema.optionalKey(Schema.NullOr(Schema.String)),
    tags: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    workspaceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    proxy: Schema.optionalKey(Proxy),
  }),
);
const accessOf = bodyOf(Schema.Struct({ access: Schema.Json }));
const idleOf = bodyOf(Schema.Struct({ value: Schema.NullOr(Schema.Finite) }));
const proxyOf = bodyOf(Schema.Struct({ proxy: Proxy }));

/** An Aperture that is only in memory, as its control API and its sessions' own routes answer over HTTP. */
export const startAperture = Effect.fnUntraced(function* () {
  const workshop = makeWorkshop();
  const { all: sessions, add, begin, mcpOf, now: ofSessions } = makeSessions(workshop);
  const devTools = makeDevTools();
  /** What the token may do, for tests to change. */
  const now = Object.assign(ofSessions, {
    scopes: ["sessions:write"],
    isAway: false,
    /** How often it was asked while it was. */
    missed: 0,
    /** What pages have as their icon. */
    icon: { type: "image/png", body: new Blob([PIXEL]) },
    /** The most seconds that a session may be without use before it sleeps. */
    longestIdle: null as number | null,
  });
  /** What tickets were asked to allow. */
  const allowed: Array<unknown> = [];
  /** What pictures of tabs were asked for, by what is behind the `?`. */
  const pictures: Array<string> = [];

  const routes = Effect.fnUntraced(function* (id: string, route: string, request: Request) {
    const session = sessions.get(id);
    if (session?.observedState !== "running") {
      return new Response("the session does not run", { status: 409 });
    }
    if (/^targets\/\d+\/favicon$/.test(route)) {
      return new Response(now.icon.body, { headers: { "content-type": now.icon.type } });
    }
    if (/^targets\/\d+\/auto-close$/.test(route) && request.method === "PUT") {
      return new Response(null, { status: 204 });
    }
    switch (route) {
      case "targets":
        return Response.json(session.tabs.map((tab) => ({ id: `T${tab.tab}`, watched: false, ...tab })));
      case "targets/1/screenshot.png":
      case "targets/2/screenshot.png":
        pictures.push(new URL(request.url).search);
        return new Response(PIXEL, { headers: { "content-type": "image/png" } });
      case "files/recordings/take.edited.mp4":
        return new Response(new Uint8Array([0, 255, 17]));
      case "files/recordings/take.mkv":
        return new Response(new Uint8Array([0, 255, 19]));
      case "mcp":
        return yield* mcpOf(session).serve(request);
      default:
        return new Response("no such thing", { status: 404 });
    }
  });

  const control = Effect.fnUntraced(function* (origin: string, url: URL, request: Request) {
    const [group = "", id = "", what = ""] = url.pathname.split("/").slice(3);
    const above = {
      min: null,
      max: now.longestIdle === null ? null : { value: now.longestIdle, level: "instance" },
      allowed: null,
    };
    if (group === "account" && id === "settings") {
      const settings = [
        { key: "newerThanLoft", here: { value: "x" }, above: { min: null, max: null, allowed: null } },
        { key: "suspendIdleAfter", here: null, above },
      ];
      return Response.json({ data: { settings } });
    }
    if (group === "account") {
      return Response.json({
        data: {
          id: "account",
          name: "Loft bot",
          admin: false,
          kind: "service",
          email: null,
          createdAt: EPOCH,
          disabledAt: null,
          scopes: now.scopes,
          resources: null,
        },
      });
    }
    if (group === "workspaces") {
      return Response.json({
        data: [
          { id: "team-id", name: "Team", createdAt: EPOCH, role: "member", members: 2, sessions: 0, snapshots: 0 },
        ],
        meta: { next: null },
      });
    }
    if (id === "" && request.method === "POST") {
      const { label = null, tags = {}, workspaceId = null, proxy = null } = yield* createdOf(request);
      return Response.json({ data: shown(begin({ label, tags, workspaceId, proxy })) }, { status: 201 });
    }
    if (id === "") {
      const [name, value] = (url.searchParams.get("tag") ?? "").split("=");
      const found = [...sessions.values()].filter(({ tags }) => name === "" || tags[name ?? ""] === value);
      return Response.json({ data: found.map(shown), meta: { next: null } });
    }
    const session = sessions.get(id);
    if (session === undefined) {
      return refusal(404, "SessionNotFound", "Session not found", { id });
    }
    if (request.method === "DELETE") {
      sessions.delete(id);
      return new Response(null, { status: 204 });
    }
    if (what === "tickets") {
      allowed.push((yield* accessOf(request)).access);
      return Response.json(
        {
          data: {
            ticket: TICKET,
            expiresAt: DateTime.formatIso(DateTime.add(yield* DateTime.now, { minutes: 10 })),
            url: `${origin}/n/node/sessions/${id}/?token=${TICKET}`,
          },
        },
        { status: 201 },
      );
    }
    if (what === "settings") {
      const { value } = yield* idleOf(request);
      if (now.longestIdle !== null && (value === null || value > now.longestIdle)) {
        return Response.json(
          {
            error: {
              code: "SettingOutOfBounds",
              message: "Too long",
              details: { key: "suspendIdleAfter", level: "instance" },
            },
          },
          { status: 400 },
        );
      }
      session.idle = value;
      const effective = { value, source: "session", locked: false, clamped: false, perNode: false };
      const view = { here: { value }, effective, inherited: effective, above, changeable: true, bounds: true };
      return Response.json({ data: { key: "suspendIdleAfter", ...view } });
    }
    if (what === "proxy") {
      if (request.method === "PUT") {
        session.proxy = (yield* proxyOf(request)).proxy;
      }
      return Response.json({ data: { proxy: session.proxy } });
    }
    if (what === "shares") {
      return Response.json({ data: [], meta: { next: null } });
    }
    if (what === "suspend" || what === "resume") {
      const state = what === "suspend" ? "suspended" : "running";
      Object.assign(session, { desiredState: state, observedState: state });
    }
    return Response.json({ data: shown(session) });
  });

  const takeSocket = Effect.fnUntraced(
    function* (path: string, socket: Socket.Socket) {
      const target = /\/cdp\/devtools\/page\/([^/]+)$/.exec(path)?.[1];
      if (target !== undefined) {
        return yield* devTools.take(target, socket);
      }
      const session = sessions.get(/^\/n\/node\/sessions\/([^/]+)\/tunnel$/.exec(path)?.[1] ?? "");
      return session === undefined ? undefined : yield* attach(session, socket);
    },
    (effect) => Effect.ignore(effect),
  );

  const origin = yield* serve(
    (here) => (request) => {
      const url = new URL(request.url);
      if (now.isAway) {
        now.missed += 1;
        return Effect.succeed(new Response("bad gateway", { status: 502 }));
      }
      if (request.headers.get("authorization") !== `Bearer ${APERTURE_TOKEN}`) {
        return Effect.succeed(refusal(401, "Unauthorized", "nobody is signed in"));
      }
      const [, id, route] = /^\/n\/node\/sessions\/([^/]+)\/(.*)$/.exec(url.pathname) ?? [];
      return id === undefined || route === undefined ? control(here, url, request) : routes(id, route, request);
    },
    0,
    takeSocket,
  );
  return {
    origin,
    sessions,
    add,
    now,
    allowed,
    pictures,
    keys: devTools.keys,
    workshop,
    visit: (id: string, address: string) => visit(sessions.get(id), address),
  };
});
