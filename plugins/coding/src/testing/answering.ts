import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

/** What a host answers with a status of its own, or with headers. Anything else in a table is the body of a 200. */
export class Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string>>;
  constructor(status: number, body: unknown, headers: Readonly<Record<string, string>>) {
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
}
export const reply = (status: number, body: unknown = "", headers: Readonly<Record<string, string>> = {}): Reply =>
  new Reply(status, body, headers);

/** What a client has asked, in the order in which it did. */
export interface AskedOf {
  /** As the table has it. */
  readonly route: string;
  readonly query: Readonly<Record<string, string>>;
  readonly authorization: string | undefined;
  readonly body: string;
  /** The same, read; nothing without one. */
  readonly json: unknown;
  /** What it sent as a form. */
  readonly form: Readonly<Record<string, unknown>> | undefined;
}

interface Host {
  /** By method and address, such as `GET api.example/repos`. An answer may go by the address, as pages of a list do. */
  readonly answers: Readonly<Record<string, unknown>>;
  /** What it answers to all else. */
  readonly missing: unknown;
  /** The address in the table, if not the host with the path. */
  readonly addressOf?: (url: URL) => string;
  /** How it calls what is text and not JSON. */
  readonly textType?: string;
}

/** An HTTP client for tests of an adapter, which has a host answer from a table. */
export function answering({
  answers,
  missing,
  addressOf = ({ host, pathname }) => `${host}${pathname}`,
  textType = "application/json",
}: Host) {
  const asked: Array<AskedOf> = [];
  const http = HttpClient.make((request, url) => {
    const route = `${request.method} ${addressOf(url)}`;
    const body = request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
    asked.push({
      route,
      query: Object.fromEntries(url.searchParams),
      authorization: request.headers["authorization"],
      body,
      form: request.body._tag === "FormData" ? Object.fromEntries(request.body.formData) : undefined,
      get json() {
        return body === "" ? undefined : decodeBody(body);
      },
    });
    const found = answers[route];
    const said: unknown = typeof found === "function" ? found(url) : (found ?? reply(404, missing));
    const { status, body: told, headers } = said instanceof Reply ? said : reply(200, said);
    const isText = typeof told === "string";
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(status === 204 ? null : isText ? told : JsonText.of(told), {
          status,
          headers: { "content-type": isText ? textType : "application/json", ...headers },
        }),
      ),
    );
  });
  return { asked, http };
}
