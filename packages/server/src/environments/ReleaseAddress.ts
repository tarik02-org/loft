import type { SetupFailed } from "@loft/plugin/server/Setup";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";

/** Where a person has said that Loft's own releases are, if not at GitHub. */
export class ReleaseAddress extends Context.Service<
  ReleaseAddress,
  {
    /** As it is now, with what puts its credential to a request. */
    readonly now: Effect.Effect<
      | {
          readonly url: string;
          readonly sign: (request: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest;
        }
      | undefined,
      SetupFailed
    >;
  }
>()("@loft/server/environments/ReleaseAddress") {}
