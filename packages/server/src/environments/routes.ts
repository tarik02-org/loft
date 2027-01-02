import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { OwnTls } from "../secrets/OwnTls.ts";
import { Site } from "../site/Site.ts";
import { Stopping } from "../site/Stopping.ts";
import { ComputerLinks } from "./ComputerLinks.ts";
import { Plugins } from "../plugins/Plugins.ts";
import { isWord, none, programScript } from "./linkScript.ts";
import type { ScriptFor } from "./linkScript.ts";
import { isProgram, ProgramFiles } from "./ProgramFiles.ts";
import type { ProgramName } from "./ProgramFiles.ts";

/** Somebody calls by a WebSocket, whom nobody has asked yet who they are. */
const called = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const site = yield* Site;
  const at = site.calledAt(request.headers);
  // One that ends soon would send it on at once: another server is there by now, or will be.
  return at === undefined || (yield* Stopping).isStopping()
    ? undefined
    : {
        origin: at.origin,
        pin: at.pin,
        address: site.visitorOf(request).address,
        socket: yield* request.upgrade,
      };
});
const LATER = HttpServerResponse.empty({ status: 503 });
const whileCalled = <E, R>(answer: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  answer.pipe(
    Effect.scoped,
    Effect.catchTags({
      HttpServerError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
      SocketError: () => Effect.succeed(HttpServerResponse.empty()),
    }),
  );

/** Where Loft Link calls. */
const computerRoute = HttpRouter.add(
  "GET",
  "/api/link",
  whileCalled(
    Effect.gen(function* () {
      const call = yield* called;
      if (call === undefined) {
        return LATER;
      }
      yield* (yield* ComputerLinks).serve(call);
      return HttpServerResponse.empty();
    }),
  ),
);

/** Where programs of plugins call. */
const programRoute = HttpRouter.add(
  "GET",
  "/api/program/:program",
  whileCalled(
    Effect.gen(function* () {
      const { program = "" } = yield* HttpRouter.params;
      const known = yield* (yield* Plugins).program(program);
      // The plugin may be on its way, or turned on again.
      const call = known === undefined ? undefined : yield* called;
      if (known === undefined || call === undefined) {
        return LATER;
      }
      const { origin, pin, socket } = call;
      const ownTls = yield* OwnTls;
      const met = pin ?? (yield* ownTls.now)?.pin;
      yield* known.hear({
        origin,
        pin,
        socket,
        ending: Effect.raceFirst((yield* Stopping).begun, ownTls.changedFrom(met)),
      });
      return HttpServerResponse.empty();
    }),
  ),
);

const NOT_FOUND = HttpServerResponse.empty({ status: 404 });
const asText = HttpServerResponse.text;
const TEXT = {
  contentType: "text/plain; charset=utf-8",
  headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
};

/**
 * What a person runs on a machine to add it, or to sign in there. It is the same for any word and spends none, so whoever looks at the address
 * first, as a chat does for a preview, does no harm, and learns no more than where this Loft is.
 */
const scriptOf = Effect.fnUntraced(function* (program: ProgramName, word: string, reader: ScriptFor = "shell") {
  const at = (yield* Site).calledAt((yield* HttpServerRequest.HttpServerRequest).headers);
  if (at === undefined || !isWord(program, word)) {
    return NOT_FOUND;
  }
  const { origin } = at;
  const pin = at.pin ?? (yield* (yield* OwnTls).offered);
  const hashes = yield* (yield* ProgramFiles).hashes(program);
  return asText(
    hashes === undefined ? none(program, reader) : programScript(program, reader, { origin, pin, word, hashes }),
    TEXT,
  );
});
const scriptRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/link/:word",
    Effect.flatMap(HttpRouter.params, ({ word = "" }) => scriptOf("loft", word)),
  ),
  HttpRouter.add(
    "GET",
    "/link/windows/:word",
    Effect.flatMap(HttpRouter.params, ({ word = "" }) => scriptOf("loft", word, "powershell")),
  ),
  HttpRouter.add(
    "GET",
    "/link/windows/:program/:word",
    Effect.flatMap(HttpRouter.params, ({ program = "", word = "" }) =>
      isProgram(program) ? scriptOf(program, word, "powershell") : Effect.succeed(NOT_FOUND),
    ),
  ),
  HttpRouter.add(
    "GET",
    "/link/:program/:word",
    Effect.flatMap(HttpRouter.params, ({ program = "", word = "" }) =>
      isProgram(program) ? scriptOf(program, word) : Effect.succeed(NOT_FOUND),
    ),
  ),
);

const AS_FILE = {
  contentType: "application/octet-stream",
  headers: { "cache-control": "no-cache", "x-content-type-options": "nosniff" },
};

/** What a program of a plugin needs beside itself. It is large, and so goes out as it is read. */
const fileOfPlugin = Effect.fnUntraced(
  function* (name: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* (yield* Plugins).programFile(name);
    if (path === undefined) {
      return NOT_FOUND;
    }
    const { size } = yield* fs.stat(path);
    return HttpServerResponse.stream(fs.stream(path), { ...AS_FILE, contentLength: Number(size) });
  },
  Effect.catchTags({
    SetupFailed: ({ detail }) => Effect.succeed(asText(detail, { ...TEXT, status: 503 })),
    PlatformError: () => Effect.succeed(LATER),
  }),
);

/** Shorter than what most proxies wait for an answer. Loft gets it further meanwhile. */
const ANSWERED = Duration.seconds(45);
/** One of Loft's own. Where Loft asked for it is for the log alone: whoever asks here is not signed in. */
const ownFile = Effect.fnUntraced(
  function* (name: string) {
    const bytes = yield* (yield* ProgramFiles).read(name);
    return bytes === undefined ? yield* fileOfPlugin(name) : HttpServerResponse.uint8Array(bytes, AS_FILE);
  },
  (answer, name) =>
    answer.pipe(
      Effect.catchTag("SetupFailed", ({ detail }) =>
        Effect.as(
          Effect.logWarning("A program could not be given out", { name, detail }),
          asText(`Your Loft couldn't download ${name}. Its log says why, and what to do.`, { ...TEXT, status: 503 }),
        ),
      ),
      Effect.timeoutOrElse({
        duration: ANSWERED,
        orElse: () =>
          Effect.succeed(
            asText(`Your Loft is still downloading ${name}. Try again in a minute.`, { ...TEXT, status: 503 }),
          ),
      }),
    ),
);

/** The programs themselves, and what they need. */
const fileRoute = HttpRouter.add(
  "GET",
  "/link/files/:name",
  Effect.gen(function* () {
    const { name } = yield* HttpRouter.schemaPathParams(Schema.Struct({ name: Schema.String }));
    return yield* ownFile(name);
  }).pipe(Effect.catchTag("SchemaError", () => Effect.succeed(NOT_FOUND))),
);

export const computerRoutes = Layer.mergeAll(computerRoute, programRoute, scriptRoutes, fileRoute);
