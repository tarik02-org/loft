import type { Opened, Place, Who } from "@loft/plugin/server/SignInService";
import { pageAt } from "@loft/domain/Connection";
import { credentialRefOf } from "@loft/domain/Credential";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { Method } from "./described.ts";
import { headersOf } from "./headers.ts";
import { askService, ServiceAway } from "./tokenEndpoint.ts";
import type { CredentialValue } from "./value.ts";

/** The service does not take what it was signed in with. */
export class NotTaken extends Schema.TaggedError<NotTaken>()("NotTaken", {}) {}

export const urlAt = (address: string, place: Place): string =>
  typeof place === "string" ? pageAt(address, place) : place(address);

const Fields = Schema.Record(Schema.String, Schema.Json);
const decodeFields = Schema.decodeEffect(Schema.fromJsonString(Fields));
const isFields = Schema.is(Fields);
const decodeList = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Fields)));

/** What is at a path such as `data.name`. */
const at = (answer: Schema.Json, path: string): Schema.Json | undefined =>
  path.split(".").reduce<Schema.Json | undefined>((found, key) => (isFields(found) ? found[key] : undefined), answer);

/** The longest name that is shown and made part of a credential's. */
const LONGEST = 80;

/** Asks a service who is signed in with these headers. */
const whoIs = Effect.fn("whoIs")(function* (
  { at: page, field, otherwise }: Who,
  address: string,
  headers: Readonly<Record<string, Redacted.Redacted>>,
): Effect.fn.Return<string | null, NotTaken | ServiceAway, HttpClient.HttpClient> {
  const away = (detail: string) => new ServiceAway({ address, detail });
  const { response, text } = yield* askService(
    address,
    HttpClientRequest.get(urlAt(address, page)).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeaders(Record.map(headers, Redacted.value)),
    ),
  );
  const strange = Effect.fail(away(`answered with HTTP ${response.status}. Check the address`));
  return yield* HttpClientResponse.matchStatus(response, {
    "2xx": () =>
      decodeFields(text).pipe(
        Effect.catchTag("SchemaError", () => away("isn't the expected service. Check the address")),
        Effect.map((fields) => {
          const name = at(fields, field);
          return typeof name === "string" && name !== "" ? Excerpt.clip(name, LONGEST) : null;
        }),
      ),
    401: () => Effect.fail(new NotTaken()),
    // It is good, but not for asking this, as some tokens are.
    403: () => Effect.succeed(null),
    404: () => (otherwise === undefined ? strange : whoIs(otherwise, address, headers)),
    orElse: () => strange,
  });
});

/** Whom the service says that it is; none if it does not say. */
export const loginOf = Effect.fnUntraced(function* ({ who }: Method, address: string, value: CredentialValue) {
  return who === undefined
    ? null
    : yield* whoIs(who, address, yield* Effect.orDie(headersOf(credentialRefOf("new"), value)));
});

/** What a sign-in opens, each once; nothing if its service does not say it now. */
export const openedBy = Effect.fnUntraced(function* (
  { at: page, field }: Opened,
  address: string,
  value: CredentialValue,
) {
  const headers = yield* Effect.orDie(headersOf(credentialRefOf("new"), value));
  const request = HttpClientRequest.get(urlAt(address, page)).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.setHeaders(Record.map(headers, Redacted.value)),
  );
  return yield* askService(address, request).pipe(
    Effect.flatMap(({ text }) => decodeList(text)),
    Effect.map((list): ReadonlyArray<string> | undefined => [
      ...new Set(
        list.flatMap((one) => {
          const found = at(one, field);
          return typeof found === "string" && URL.canParse(found) ? [found] : [];
        }),
      ),
    ]),
    Effect.catchTag(["ServiceAway", "SchemaError"], (error) =>
      Effect.as(Effect.logWarning("A service did not say what a sign-in opens", { address, error }), undefined),
    ),
  );
});
