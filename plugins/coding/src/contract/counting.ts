import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { HttpClientResponse } from "effect/http/HttpClientResponse";

import { Counting } from "./Adapters.ts";
import type { Counted } from "./Adapters.ts";

/** Seconds since the epoch, or a time as text. */
const timeOf = (text: string): number | null =>
  /^\d+$/.test(text) ? Number(text) * 1000 : Option.getOrNull(Option.map(DateTime.make(text), DateTime.toEpochMillis));

/** Whether no more is left of something than this part of it, until there is more again. */
export const isScarce = ({ left, most, resetsAt }: Counted, reserve: number, now: number): boolean =>
  left < most * reserve && (resetsAt === null || resetsAt > now);

/** Tells what the headers of an answer say is left, which begin alike: `x-ratelimit-limit`, `-remaining`, `-reset`. */
export const counting =
  (prefix: string, nameOf: (headers: HttpClientResponse["headers"]) => string | undefined) =>
  ({ headers }: Pick<HttpClientResponse, "headers">): Effect.Effect<void> => {
    const name = nameOf(headers);
    const [left, most] = [headers[`${prefix}-remaining`], headers[`${prefix}-limit`]].map(Number);
    return name === undefined || left === undefined || most === undefined || !(left >= 0) || !(most > 0)
      ? Effect.void
      : Effect.flatMap(Counting, (tell) =>
          tell({ name, left, most, resetsAt: timeOf(headers[`${prefix}-reset`] ?? "") }),
        );
  };
