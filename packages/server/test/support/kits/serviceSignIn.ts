import { StartedSignIn } from "@loft/domain/Connection";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";

import { cookieOf } from "../loft/apiServer.ts";
import type { Server } from "../loft/apiServer.ts";

const decodeStarted = Schema.decodeUnknownSync(Schema.fromJsonString(StartedSignIn));

/** Starts as the app does, and goes to the page as the browser does, up to the way back. `body` is a `StartSignIn`. */
export const startSignIn = Effect.fnUntraced(function* (
  server: Server,
  session: string,
  body: Readonly<Record<string, unknown>>,
) {
  const started = yield* server.request("POST /api/connections/sign-in", { headers: { cookie: session }, body });
  if (started.status >= 300) {
    throw new Error(started.text);
  }
  const { page: at, leadsBack } = decodeStarted(started.text);
  const page = new URL(at);
  const back = new URL(
    (yield* Effect.promise(() => fetch(page, { redirect: "manual" }))).headers.get("location") ?? "",
  );
  return { started, page, leadsBack, browser: cookieOf(started), back, path: `${back.pathname}${back.search}` };
});

/** Comes back that way, and answers where that leads, with what its address says. */
export const comeBack = Effect.fnUntraced(function* (server: Server, path: string, headers: Record<string, string>) {
  const response = yield* Effect.promise(() => fetch(`http://${server.host}${path}`, { redirect: "manual", headers }));
  const location = new URL(response.headers.get("location") ?? "");
  const come: {
    readonly response: Response;
    readonly location: URL;
    readonly signedIn?: string;
    readonly connection?: string;
    readonly settings?: string;
  } = { response, location, ...Object.fromEntries(location.searchParams) };
  return come;
});

/** Comes back that way, and goes away before there is an answer, once `until` is done. */
export const comeBackAndLeave = Effect.fnUntraced(function* (
  server: Server,
  path: string,
  headers: Record<string, string>,
  until: Effect.Effect<unknown>,
) {
  const coming = yield* Effect.forkChild(
    Effect.tryPromise((signal) => fetch(`http://${server.host}${path}`, { redirect: "manual", headers, signal })),
  );
  yield* until;
  yield* Fiber.interrupt(coming);
});

/** Comes back with a browser that has not begun it, and answers with the page that it is shown. */
export const comeBackElsewhere = (server: Server, path: string, headers: Record<string, string>) =>
  Effect.promise(() =>
    fetch(`http://${server.host}${path}`, { redirect: "manual", headers }).then((response) => response.text()),
  );

const LINK = /href="(loft:[^"]+)"/;
/** The link to the desktop app on that page. */
export const shellLinkIn = (page: string) => LINK.exec(page)?.[1]?.replaceAll("&amp;", "&");

/** What the address says that a browser is led to which does all of it. */
export const signedInBy = Effect.fnUntraced(function* (
  server: Server,
  { path, browser }: Effect.Success<ReturnType<typeof startSignIn>>,
) {
  const { location } = yield* comeBack(server, path, { cookie: browser });
  return Object.fromEntries(location.searchParams);
});
