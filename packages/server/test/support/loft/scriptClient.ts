import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";

/**
 * Asks a server over RPC as a script does, with a POST for each request, until the scope closes. If the server breaks over
 * one, the last that it has `said` is told.
 */
export const scriptClient = (
  origin: string,
  headers: () => Readonly<Record<string, string>>,
  said: () => string = () => "",
) =>
  Effect.gen(function* () {
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest((asked) =>
        asked.pipe(HttpClientRequest.prependUrl(`${origin}/api/rpc`), HttpClientRequest.setHeaders(headers())),
      ),
      // Else a refusal is only an empty answer, and a test that fails does not say which one.
      HttpClient.filterStatusOk,
      HttpClient.tapError(({ response }) =>
        response !== undefined && response.status >= 500
          ? Effect.logError("A server broke over a request", { status: response.status, said: said() })
          : Effect.void,
      ),
    );
    return yield* RpcClient.make(LoftRpcs).pipe(
      Effect.provideServiceEffect(RpcClient.Protocol, RpcClient.makeProtocolHttp(client)),
    );
  }).pipe(
    Effect.provide([
      Layer.provide(NodeHttpClient.layerUndiciNoDispatcher, NodeHttpClient.dispatcherLayerGlobal),
      RpcSerialization.layerNdjson,
    ]),
  );
