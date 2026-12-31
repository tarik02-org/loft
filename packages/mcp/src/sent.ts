import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Stream from "effect/Stream";

/** Its head goes out at once: Node keeps it until there is something of the body, for which a client may wait long. */
export const sent = (response: Response) => {
  const { body, status, headers } = response;
  return body === null
    ? HttpServerResponse.fromWeb(response)
    : HttpServerResponse.stream(
        Stream.concat(
          Stream.make(new Uint8Array()),
          Stream.fromReadableStream({ evaluate: () => body, onError: (cause) => cause }),
        ),
        { status, headers },
      );
};
