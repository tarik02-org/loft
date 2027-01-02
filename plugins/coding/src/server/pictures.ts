import { Requests, requestsOf } from "@loft/plugin/server/Requests";
import type { AnsweredRequests } from "@loft/plugin/server/Requests";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Accounts } from "../contract/Accounts.ts";
import { AccountId, ForgeProblem, RepositoryName } from "../contract/Forge.ts";
import type { RepositoryRef } from "../contract/Forge.ts";
import { fileNameOf, nameInAddress, pictureOnHost, shownTypeOf } from "../contract/pictures.ts";
import { PICTURE, PLUGIN } from "../topics.ts";
import { Forges } from "./Forges.ts";
import { refused } from "./usable.ts";

/** In bytes. The largest videos that GitHub takes are as large. */
export const LARGEST = 100 * 1024 * 1024;

/** The same of one that an agent looks at, or puts there. */
export const LARGEST_READ = 20 * 1024 * 1024;

const tooLarge = () => refused("The picture is too large to be shown here.");

interface PictureOf extends RepositoryRef {
  /** As a text has it. */
  readonly address: string;
}

/** Gets what a text on a host shows, as the account there: nothing else than its pictures and videos. */
export const makePictures = Effect.fn("makePictures")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;

  return Effect.fn("Pictures.get")(function* (
    { accountId, repository, address: written }: PictureOf,
    { range, most }: { readonly range?: string | undefined; readonly most: number },
  ) {
    const account = (yield* accounts.list).find(({ id }) => id === accountId);
    const adapter = account === undefined ? undefined : (yield* forges.adapters).get(account.kind);
    const address =
      account === undefined || adapter === undefined
        ? undefined
        : pictureOnHost({ address: account.address, repository }, adapter.forge, written);
    if (address === undefined || adapter?.picture === undefined) {
      return yield* new ForgeProblem({
        reason: { _tag: "Missing" },
        detail: "This is no picture of the host of the account.",
      });
    }
    const response = yield* accounts.ask(accountId, ({ picture }, host) =>
      picture === undefined ? Effect.die("It was there") : picture({ ...host, repository }, { address, range }),
    );
    const { headers } = response;
    const type = shownTypeOf(nameInAddress(address), headers["content-type"]);
    if (type === undefined) {
      return yield* refused("Its host has something else there than a picture or a video.");
    }
    // Of a packed answer it says something else than how large the picture is.
    const said =
      headers["content-encoding"] === undefined ? Number(headers["content-length"] ?? Number.NaN) : Number.NaN;
    const size = Number.isInteger(said) ? said : undefined;
    const whole = Number(/\/(\d+)$/.exec(headers["content-range"] ?? "")?.[1] ?? size ?? 0);
    if (whole > most) {
      return yield* tooLarge();
    }
    return {
      name: fileNameOf(nameInAddress(address), type),
      type,
      size,
      range: HttpClientResponse.matchStatus(response, {
        206: () => headers["content-range"],
        orElse: () => undefined,
      }),
      bytes: response.stream.pipe(
        Stream.catchTag("HttpClientError", ({ message }) =>
          Stream.fail(new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: message })),
        ),
        Stream.limitBytes(most, () => Stream.fail(tooLarge())),
      ),
    };
  });
});

const Wanted = Schema.Struct({ account: AccountId, repository: RepositoryName, address: Schema.String });

/** Pictures that a page shows, for a person who is signed in: accounts are theirs. */
export const requests = Requests.addMade(
  Effect.map(makePictures(), (get): AnsweredRequests => {
    const picture = Effect.gen(function* () {
      const { headers: asked } = yield* HttpServerRequest.HttpServerRequest;
      const { account, ...wanted } = yield* HttpServerRequest.schemaSearchParams(Wanted);
      const { name, type, size, range, bytes } = yield* get(
        { accountId: account, ...wanted },
        { range: asked["range"], most: LARGEST },
      );
      return HttpServerResponse.stream(
        Stream.tapError(bytes, (error) => Effect.logWarning("A picture broke off", { error })),
        {
          status: range === undefined ? 200 : 206,
          contentType: type,
          ...(size === undefined ? {} : { contentLength: size }),
          headers: {
            ...(range === undefined ? {} : { "content-range": range, "accept-ranges": "bytes" }),
            // A drawing can have scripts in it. As a picture it runs none, and by itself it is only saved.
            "content-disposition": `${type === "image/svg+xml" ? "attachment" : "inline"}; filename*=UTF-8''${PercentCode.encodeStrict(name)}`,
            "content-security-policy": "default-src 'none'; sandbox",
            "x-content-type-options": "nosniff",
            "cache-control": "private, max-age=3600",
          },
        },
      );
    }).pipe(
      Effect.catchTags({
        ForgeProblem: ({ reason, message }) =>
          Effect.succeed(
            HttpServerResponse.text(message, {
              status: reason._tag === "Unavailable" || reason._tag === "Busy" ? 502 : 404,
              headers: { "cache-control": "no-store" },
            }),
          ),
        SchemaError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
      }),
    );
    return Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ url, method }) =>
      url.split("?")[0] === `${requestsOf(PLUGIN)}/${PICTURE}` && method === "GET"
        ? picture
        : Effect.succeed(HttpServerResponse.empty({ status: 404 })),
    );
  }),
);
