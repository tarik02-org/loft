import { Rejected } from "@loft/domain/error";
import { ask } from "@loft/plugin/host/ask";
import * as Effect from "effect/Effect";
import { HttpClientError, StatusCodeError, TransportError } from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import { expect, it } from "vite-plus/test";

import { run } from "#/connection/client.ts";

const AWAY = "Loft's server isn't responding";
const request = HttpClientRequest.get("/api/auth/sessions");

it("says the same of a lost connection, whoever asked and whichever way", async () => {
  const reason = new RpcClientDefect({ message: "socket closed", cause: undefined });
  await expect(ask(Effect.fail(new RpcClientError({ reason })))).rejects.toThrow(AWAY);
  const lost = new TransportError({ request, cause: new TypeError("Failed to fetch") });
  await expect(run(Effect.fail(new HttpClientError({ reason: lost })))).rejects.toThrow(AWAY);
});

it("leaves what the server itself said", async () => {
  await expect(ask(Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: "It is taken" })))).rejects.toThrow(
    "It is taken",
  );
  const response = HttpClientResponse.fromWeb(request, new Response("", { status: 500 }));
  const refused = new HttpClientError({ reason: new StatusCodeError({ request, response }) });
  await expect(run(Effect.fail(refused))).rejects.not.toThrow(AWAY);
});
