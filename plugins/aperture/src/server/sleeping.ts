import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

import { timeName } from "../browserSettings.ts";
import { answered } from "./problem.ts";
import type { OpenServer } from "./Servers.ts";

const Bound = Schema.NullOr(Schema.Struct({ value: Schema.Finite }));
const decodeSettings = HttpClientResponse.schemaBodyJson(
  Schema.Struct({
    data: Schema.Struct({
      settings: Schema.Array(
        Schema.Struct({
          key: Schema.String,
          here: Schema.NullOr(
            Schema.Struct({ min: Schema.optionalKey(Schema.Finite), max: Schema.optionalKey(Schema.Finite) }),
          ),
          above: Schema.Struct({ min: Bound, max: Bound }),
        }),
      ),
    }),
  }),
);

/** Why an Aperture does not let its browsers sleep only after so many seconds, or `null` never; nothing if it does. */
export const refusedAt = Effect.fnUntraced(function* (
  { name, address, token, placeId }: OpenServer,
  seconds: number | null,
) {
  // Not by Aperture's own client: that takes no answer with a setting in it that is newer than itself.
  const response = yield* (yield* HttpClient.HttpClient).execute(
    HttpClientRequest.get(`${address}/api/control/account/settings`).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.setUrlParams(placeId === null ? {} : { workspaceId: placeId }),
    ),
  );
  const { data } = yield* decodeSettings(response);
  const { here, above } = data.settings.find(({ key }) => key === "suspendIdleAfter") ?? {};
  const least = Math.max(here?.min ?? 0, above?.min?.value ?? 0);
  const most = Math.min(here?.max ?? Infinity, above?.max?.value ?? Infinity);
  const wanted = seconds ?? Infinity;
  return wanted > most
    ? `${name} allows ${timeName(most)} at most`
    : wanted < least
      ? `${name} allows ${timeName(least)} at least`
      : undefined;
}, answered("Aperture"));
