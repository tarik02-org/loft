import { mimeTypeOf } from "@loft/domain/mimeType";
import { fileResponse } from "@loft/plugin/server/fileResponse";
import { Requests, requestsOf } from "@loft/plugin/server/Requests";
import type { AnsweredRequests } from "@loft/plugin/server/Requests";
import * as PosixPath from "@loft/utils/PosixPath";
import type { Server } from "@tus/server";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { FILE, onHost, UPLOADS } from "../HostFile.ts";
import { PLUGIN } from "../topics.ts";
import { HostFiles } from "./HostFiles.ts";
import { makeTus } from "./tus.ts";

const BELOW = requestsOf(PLUGIN);
const says = (status: number) => (error: { readonly message: string }) =>
  Effect.succeed(HttpServerResponse.text(error.message, { status }));

const answering = (files: HostFiles["Service"], tus: Server): AnsweredRequests => {
  const upload = HttpServerRequest.HttpServerRequest.pipe(
    Effect.flatMap(HttpServerRequest.toWeb),
    Effect.flatMap((request) => Effect.promise(() => tus.handleWeb(request))),
    Effect.map((response) => HttpServerResponse.fromWeb(response)),
    Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 })),
  );
  const save = Effect.gen(function* () {
    const { id, path } = yield* HttpServerRequest.schemaSearchParams(Schema.Struct(onHost));
    const { source, modifiedAt } = yield* files.open(id, path);
    const name = PosixPath.name(path);
    return yield* fileResponse({ name, mimeType: mimeTypeOf(name) }, source, {
      cached: "no-store",
      version: `${modifiedAt}-${source.size}`,
    });
  }).pipe(
    Effect.catchTags({
      HostProblem: says(409),
      HostUntrusted: says(409),
      SchemaError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
    }),
  );
  return Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ url, method }) => {
    const [path = ""] = url.split("?");
    return path === `${BELOW}/${FILE}` && method === "GET"
      ? save
      : path === `${BELOW}/${UPLOADS}` || path.startsWith(`${BELOW}/${UPLOADS}/`)
        ? upload
        : Effect.succeed(HttpServerResponse.empty({ status: 404 }));
  });
};

/** Files that a person saves from a host, and those that they send there. */
export const requests = Requests.addMade(
  Effect.map(Effect.all({ files: HostFiles, tus: makeTus() }), ({ files, tus }) => answering(files, tus)),
);
