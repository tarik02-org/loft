import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { expect, it } from "@effect/vitest";

import { plainly } from "./plain.ts";

it.effect("sends addresses beside files as links too, with the files and all else as they were", () =>
  Effect.gen(function* () {
    const sent: Array<HttpClientRequest.HttpClientRequest> = [];
    const Outside = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          sent.push(request);
          return HttpClientResponse.fromWeb(request, new Response("{}"));
        }),
      ),
    );
    const form = new FormData();
    form.append("chat_id", "501");
    form.append("rich_message", JsonText.of({ markdown: "At https://a.example/?a\\=b", skip_entity_detection: true }));
    form.append("f1", new Blob(["Six"], { type: "text/plain" }), "tides.txt");
    yield* HttpClient.HttpClient.pipe(
      Effect.flatMap((client) =>
        client.execute(
          HttpClientRequest.bodyFormData(HttpClientRequest.post("https://telegram.test/bot1/sendRichMessage"), form),
        ),
      ),
      Effect.provide(plainly.pipe(Layer.provide(Outside))),
    );
    const [request] = sent;
    const all = request?.body._tag === "FormData" ? request.body.formData : new FormData();
    expect(request?.url).toMatch(/sendRichMessage$/);
    expect(all.get("chat_id")).toBe("501");
    expect(all.get("rich_message")).toBe(
      JsonText.of({ markdown: "At <https://a.example/?a=b>", skip_entity_detection: true }),
    );
    expect(all.get("f1")).toMatchObject({ name: "tides.txt", type: "text/plain", size: 3 });
  }),
);
