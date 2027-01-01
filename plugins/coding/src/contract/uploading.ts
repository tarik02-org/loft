import * as FileSize from "@loft/utils/FileSize";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { NewPicture } from "./Adapters.ts";
import { ForgeProblem } from "./Forge.ts";
import { accepted, answered, problemOf } from "./problem.ts";

/** As a form has a file. */
export const asForm = ({ name, type, bytes }: NewPicture) =>
  Effect.sync(() => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(bytes)], name, { type }));
    return HttpClientRequest.bodyFormData(form);
  });

/** How hosts say why. */
const Refusal = Schema.Union([
  Schema.Struct({ message: Schema.String }),
  Schema.Struct({ errorMessages: Schema.NonEmptyArray(Schema.String) }),
]);
const readRefusal = HttpClientResponse.schemaBodyJson(Refusal);

interface Sending {
  readonly http: HttpClient.HttpClient;
  /** Of the host, for people. */
  readonly name: string;
  readonly request: HttpClientRequest.HttpClientRequest;
  readonly picture: NewPicture;
}

/** Sends a picture to a host, which answers with where it is. */
export const sendPicture = Effect.fnUntraced(function* ({ http, name, request, picture }: Sending) {
  const response = yield* http.execute(request).pipe(answered(name));
  const refused = Effect.fnUntraced(function* (answer: HttpClientResponse.HttpClientResponse) {
    const said = yield* Effect.orElseSucceed(readRefusal(answer), () => ({ message: `status ${answer.status}` }));
    const message = "message" in said ? said.message : said.errorMessages.join(" ");
    return yield* problemOf(name, { _tag: "BadRequest", message });
  });
  return yield* HttpClientResponse.matchStatus(response, {
    400: refused,
    413: () =>
      Effect.fail(
        new ForgeProblem({
          reason: { _tag: "Refused" },
          detail: `${name} takes no picture as large as ${picture.name}, which has ${FileSize.say(picture.bytes.length)}. Make it smaller.`,
        }),
      ),
    422: refused,
    orElse: accepted(name),
  });
});
