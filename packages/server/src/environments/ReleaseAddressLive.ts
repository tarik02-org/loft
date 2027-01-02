import { ask, rows } from "@loft/database/Store";
import { UpdateSettings } from "@loft/domain/Update";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as SqlClient from "effect/sql/SqlClient";

import { makeTokenHeader } from "../credentials/tokenHeader.ts";
import { ReleaseAddress } from "./ReleaseAddress.ts";

const asUpdates = rows(Schema.Struct({ updates: Schema.NullOr(UpdateSettings) }));
const unsigned = (request: HttpClientRequest.HttpClientRequest) => request;

export const makeReleaseAddress = Effect.fn("makeReleaseAddress")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tokenHeader = yield* makeTokenHeader({ by: "updates" });

  // The catalog is made on environments, which need this.
  const settings = ask(asUpdates(sql`SELECT settings->'updates' AS updates FROM global_settings`));

  const now = Effect.gen(function* () {
    const [row] = yield* settings;
    const { from, credential } = row?.updates ?? {};
    if (from?._tag !== "Address") {
      return undefined;
    }
    const sign =
      credential === undefined
        ? unsigned
        : yield* Effect.catchTag(tokenHeader(credential), "Rejected", ({ message }) =>
            Effect.fail(new SetupFailed({ detail: message })),
          );
    return { url: from.url, sign };
  });

  return ReleaseAddress.of({ now });
});

export const ReleaseAddressLive = Layer.effect(ReleaseAddress, makeReleaseAddress());
