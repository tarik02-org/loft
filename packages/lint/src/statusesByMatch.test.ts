import { statusesByMatch } from "./statusesByMatch.ts";
import { holds } from "./testing/holds.ts";

const RELEASES = "packages/server/src/updates/releases.ts";
const CLIENT = 'import * as HttpClient from "effect/http/HttpClient";';
const ANSWER = 'import * as HttpServerResponse from "effect/http/HttpServerResponse";';
const RESPONSE = 'import * as HttpClientResponse from "effect/http/HttpClientResponse";';

holds("statuses-by-match", statusesByMatch, {
  taken: [
    [RELEASES, `${RESPONSE} const of = HttpClientResponse.matchStatus(response, { 404: none, orElse: read });`],
    [RELEASES, `${RESPONSE} const well = HttpClientResponse.filterStatus((status) => status < 400);`],
    [RELEASES, `${CLIENT} const isReady = health.status === "ready";`],
    [RELEASES, `${CLIENT} const isLate = answer.tries > 3;`],
    // What an error of the network or of a library says.
    [RELEASES, `${CLIENT} const isGone = ({ status }: ApiFailed) => status === 404;`],
    [RELEASES, `${CLIENT} const isGone = (error: ApiFailed) => error.status === 404;`],
    [RELEASES, `${CLIENT} Effect.catchIf(asked, ({ status }) => status === 404, none);`],
    [RELEASES, `${CLIENT} Effect.retry(asked, { while: ({ status }) => status >= 500 });`],
    // An answer of our own.
    [RELEASES, `${CLIENT} ${ANSWER} const isFault = answer.status >= 500;`],
    // A response of a browser, or of an SDK.
    ["packages/web/worker/sw.ts", "if (answer.status === 200) keep(answer);"],
    ["packages/server/src/updates/releases.test.ts", `${CLIENT} const isThere = answer.status === 200;`],
  ],
  refused: [
    [RELEASES, `${ANSWER} ${RESPONSE} const isPart = response.status === 206;`],
    [RELEASES, `${CLIENT} if (response.status !== 200) fail();`],
    [RELEASES, `${CLIENT} const isSigned = signature?.status === 200;`],
    [RELEASES, `${CLIENT} const { status, text } = answer; if (404 === status) none();`],
    [RELEASES, `${CLIENT} const status = response.status; const isWell = status < 300;`],
    [RELEASES, `${CLIENT} const isWell = [200, 206].includes(response.status);`],
    [RELEASES, `${CLIENT} const isTurned = TURNED.has(response.status);`],
    [RELEASES, `${CLIENT} switch (response.status) { case 404: none(); }`],
    [RELEASES, `${CLIENT} const why = (status: number) => (status === 401 ? "the key" : "it");`],
    [RELEASES, `${CLIENT} Effect.flatMap(asked, ({ status }) => (status === 404 ? none : read));`],
    [RELEASES, `${RESPONSE} const isIn = ({ status }: HttpClientResponse.HttpClientResponse) => status === 200;`],
    [
      RELEASES,
      'import type { HttpClientResponse } from "effect/http/HttpClientResponse"; if (answer.status > 399) no();',
    ],
  ],
});
