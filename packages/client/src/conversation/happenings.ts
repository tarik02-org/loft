import { happenedIn } from "@loft/domain/loftEvents";
import { LOFT } from "@loft/domain/Subscription";
import type { Happening } from "@loft/domain/Thread";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { LongText } from "#/thread/longParts.ts";
import type { RowOf } from "#/timeline/row.ts";
import { textInJson } from "#/timeline/toolCalls.ts";
import { inLine } from "#/waking/subscriptions.ts";
import { calledServer } from "#/connection/serverTitles.ts";

const JsonObject = Schema.Record(Schema.String, Schema.Json);
const decodeDataJson = Schema.decodeUnknownOption(Schema.fromJsonString(JsonObject));
const encodeDataJsonLines = Schema.encodeSync(Schema.fromJsonString(JsonObject, { space: 2 }));

/** The data in a line and in many. Of data that was cut, both are the beginning there is. */
export const dataOf = (data: string): { readonly line: string; readonly lines: string } =>
  Option.match(decodeDataJson(data), {
    onNone: () => ({ line: data, lines: data }),
    onSome: (object) => ({ line: inLine(object), lines: encodeDataJsonLines(object) }),
  });

export const titleOf: (happening: Happening) => string = Match.valueTags({
  Event: ({ server, event, data }) =>
    server === LOFT ? happenedIn(event, textInJson(data, "title")) : `${calledServer(server)}/${event}`,
  Gap: ({ server, event }) => `Some events of ${calledServer(server)}/${event} may have been missed`,
  Ended: ({ server, event }) =>
    server === LOFT
      ? "Nothing left to wait for in another thread"
      : `No more events of ${calledServer(server)}/${event}`,
  Emitted: () => "Result of a script",
  Sandbox: ({ environment }) =>
    environment === null ? "A new sandbox can be created" : `${environment} can be used again`,
});

/** What is said of it beside its data. */
const saidOf = (happening: Happening): string =>
  happening._tag === "Ended"
    ? happening.reason
    : happening._tag === "Emitted" || happening._tag === "Sandbox"
      ? happening.text
      : [...new Set(happening.notes)].join(" · ");

const dataIn = (happening: Happening | undefined): string | undefined =>
  happening !== undefined && "data" in happening ? happening.data : undefined;

/** The data of what happened, and what is said beside it. Both may be longer than what there is of them here. */
export function textsOf({ happening, item, index }: Pick<RowOf<"woken">, "happening" | "item" | "index">): {
  readonly data: LongText;
  readonly said: LongText;
} {
  const at = { item, path: `/happenings/${index}` };
  const pick =
    (textIn: (whole: Happening | undefined) => string | undefined): LongText["pick"] =>
    (content) =>
      textIn(content._tag === "Wake" ? content.happenings[index] : undefined);
  return {
    data: { ...at, text: dataIn(happening) ?? "", pick: pick(dataIn) },
    said: { ...at, text: saidOf(happening), pick: pick((whole) => whole && saidOf(whole)) },
  };
}
