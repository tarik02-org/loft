import { isImage } from "@loft/domain/Attachment";
import { toFailure, ToolFailure } from "@loft/engine/Tool";
import type { ToolOutput } from "@loft/engine/Tool";
import { connectHttp } from "@loft/mcp/connect";
import type { JsonObject } from "@loft/mcp/McpContent";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { ApertureProblem } from "../Browser.ts";
import type { TabSize } from "../browserSettings.ts";
import { answered } from "./problem.ts";

/** Where a running session's own routes are, and what lets Loft in. */
export interface SessionRoutes {
  readonly url: string;
  readonly token: Redacted.Redacted;
}

const Target = Schema.Struct({
  /** What its DevTools know it by. */
  id: Schema.String,
  tab: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  /** Whether it is the one that somebody watched last. */
  watched: Schema.Boolean,
  /** Of the page, in its own pixels. */
  width: Schema.optionalKey(Schema.Finite),
  height: Schema.optionalKey(Schema.Finite),
});
export type Target = typeof Target.Type;
const decodeTargets = HttpClientResponse.schemaBodyJson(Schema.Array(Target));

/** Aperture may be at home, where a person said it is. It leads us to no other address. */
const IN_PRIVATE = "all";
/** Tools of Aperture say themselves when they give up, at the latest after ten minutes. */
const LONGEST_CALL = Duration.toMillis("11 minutes");

/** A session says in plain text why it refuses. */
const refused = (response: HttpClientResponse.HttpClientResponse, reason: ApertureProblem["reason"]) => () =>
  Effect.flatMap(response.text, (why) =>
    Effect.fail(
      new ApertureProblem({ reason, detail: `The browser answered ${response.status}: ${why.slice(0, 300)}` }),
    ),
  );

const request = Effect.fnUntraced(function* (
  { url, token }: SessionRoutes,
  path: string,
  params: Readonly<Record<string, number>> = {},
) {
  const response = yield* (yield* HttpClient.HttpClient).execute(
    HttpClientRequest.get(`${url}${path}`).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.setUrlParams(params),
    ),
  );
  return yield* HttpClientResponse.matchStatus(response, {
    200: (answer) => Effect.succeed(answer),
    403: refused(response, { _tag: "Forbidden" }),
    404: refused(response, { _tag: "Missing" }),
    orElse: refused(response, { _tag: "Unavailable" }),
  });
});

/** The tabs of its browser. */
export const targetsOf = (session: SessionRoutes) =>
  request(session, "/targets").pipe(Effect.flatMap(decodeTargets), answered("The browser"));

/** The tab that somebody watched last, or else the newest one. */
export const lastWatched = (targets: ReadonlyArray<Target>): Target | undefined =>
  targets.find(({ watched }) => watched) ?? targets.at(-1);

/** What a tab shows now, as a PNG: with all pixels that it is drawn with, or no wider than `width`. */
export const pictureOf = (session: SessionRoutes, tab: number, width?: number) =>
  request(session, UrlPath.make`/targets/${tab}/screenshot.png`, width === undefined ? {} : { width }).pipe(
    Effect.flatMap((response) => response.arrayBuffer),
    Effect.map((buffer) => new Uint8Array(buffer)),
    answered("The browser"),
  );

/** Larger ones are no icons. */
const LARGEST_ICON = 100_000;

/** The icon of a tab's page, if it has one. */
export const iconOf = Effect.fnUntraced(function* ({ url, token }: SessionRoutes, tab: number) {
  const response = yield* (yield* HttpClient.HttpClient).execute(
    HttpClientRequest.get(UrlPath.make`${UrlPath.raw(url)}/targets/${tab}/favicon`).pipe(
      HttpClientRequest.bearerToken(token),
    ),
  );
  const [type = ""] = (response.headers["content-type"] ?? "").split(";");
  const buffer = yield* HttpClientResponse.matchStatus(response, {
    200: ({ arrayBuffer }) => (type.startsWith("image/") ? arrayBuffer : Effect.succeed(null)),
    orElse: () => Effect.succeed(null),
  });
  return buffer === null || buffer.byteLength > LARGEST_ICON ? null : { type, bytes: new Uint8Array(buffer) };
}, answered("The browser"));

const decodeOpened = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.NonEmptyArray(
      Schema.Struct({
        tab: Schema.Int,
        viewport: Schema.optionalKey(
          Schema.NullOr(Schema.Struct({ width: Schema.Finite, height: Schema.Finite, scale: Schema.Finite })),
        ),
      }),
    ),
  ),
);

/** Agents' tabs close by themselves once nobody uses them. */
export const keepOpen = Effect.fnUntraced(function* ({ url, token }: SessionRoutes, tab: number) {
  const response = yield* (yield* HttpClient.HttpClient).execute(
    HttpClientRequest.put(UrlPath.make`${UrlPath.raw(url)}/targets/${tab}/auto-close`).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.bodyJsonUnsafe({ after_seconds: null }),
    ),
  );
  yield* HttpClientResponse.matchStatus(response, {
    "2xx": () => Effect.void,
    orElse: refused(response, { _tag: "Unavailable" }),
  });
}, answered("The browser"));

export const recordingOf = (session: SessionRoutes, id: string, kind: "raw" | "edited") =>
  request(session, UrlPath.make`/files/recordings/${kind === "raw" ? `${id}.mkv` : `${id}.edited.mp4`}`).pipe(
    Effect.flatMap((response) => response.arrayBuffer),
    Effect.map((buffer) => new Uint8Array(buffer)),
    answered("The browser", LONGEST_CALL),
  );

const connect = ({ url, token }: SessionRoutes) =>
  connectHttp({
    name: "Aperture",
    url: `${url}/mcp`,
    authorization: { headers: Effect.succeed({ authorization: `Bearer ${Redacted.value(token)}` }) },
    privateHosts: IN_PRIVATE,
    limits: { silenceMs: LONGEST_CALL, callMs: LONGEST_CALL },
  });

export const sessionTools = (session: SessionRoutes) =>
  connect(session).pipe(
    Effect.flatMap((connection) => connection.tools),
    Effect.scoped,
    answered("The browser", "3 seconds"),
  );

/** Calls one of the session's tools for agents, which people who watch see at work. */
export const callTool = Effect.fn("callTool")(
  function* (session: SessionRoutes, name: string, input: JsonObject) {
    const connection = yield* connect(session);
    const outcome = yield* connection.callTool(name, input);
    if (outcome._tag === "InputRequired") {
      return yield* new ToolFailure({ message: "The browser asks for something that Loft cannot give" });
    }
    const { content, isError } = outcome.value;
    const text = content.flatMap((part) => (part._tag === "Text" ? [part.text] : [])).join("\n");
    if (isError) {
      return yield* new ToolFailure({ message: text });
    }
    const images = content.flatMap((part) =>
      part._tag === "Image" && isImage(part) ? [{ mimeType: part.mimeType, bytes: part.bytes }] : [],
    );
    return { text, images } satisfies ToolOutput;
  },
  Effect.scoped,
  Effect.catchTag(
    ["McpUnreachable", "McpSignInNeeded", "McpProtocolBroken", "McpRefused", "McpUnsupported", "McpStoreFailed"],
    (error) => Effect.fail(toFailure(error)),
  ),
);

/** Aperture says so of a tab that is there, as long as nobody has asked it for a list since its session began. */
const NOT_KNOWN = /^no tab \d+$/;
/** Runs code there, in the `tab` that it says. */
export const runCode = (routes: SessionRoutes, input: JsonObject) => {
  const running = callTool(routes, "execute", input);
  return Effect.catchTag(running, "ToolFailure", (error) =>
    NOT_KNOWN.test(error.message)
      ? Effect.andThen(callTool(routes, "tabs", { action: "list" }), running)
      : Effect.fail(error),
  );
};

interface OpenedAs {
  readonly keepOpen?: true;
  /** Whoever it is for uses a phone. */
  readonly phone?: boolean;
  readonly size?: TabSize | undefined;
}

/** Gives a tab a size, which it keeps until somebody works in it. Aperture has the page in it once this is through. */
export const sizeTab = (routes: SessionRoutes, tab: number, size: TabSize) =>
  callTool(routes, "tabs", { action: "viewport", tab, ...size }).pipe(
    // One of another size does as well.
    Effect.ignore({ log: "Warn", message: "A tab did not take its size" }),
  );

/** Opens a page in a tab of its own. */
export const openTab = Effect.fnUntraced(function* (
  routes: SessionRoutes,
  url: string,
  { size, ...options }: OpenedAs = {},
) {
  const { text } = yield* callTool(routes, "tabs", { action: "new", url, ...options, ...size });
  const [{ tab, viewport }] = yield* Effect.catchTag(
    decodeOpened(text),
    "SchemaError",
    () => new ToolFailure({ message: "The browser did not say which tab it has opened" }),
  );
  // Only a scale without width and height needs the tab's own viewport size first.
  if (size !== undefined && (size.width === undefined || size.height === undefined)) {
    yield* sizeTab(routes, tab, { ...viewport, ...size });
  }
  return tab;
});
export const closeTab = (routes: SessionRoutes, tab: number) => callTool(routes, "tabs", { action: "close", tab });
