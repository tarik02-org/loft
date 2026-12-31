import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

/** What a program that the app brings along answers, one line of JSON at a time. */
export const answers = <Answer>(answer: Schema.Codec<Answer, Schema.Json>) => {
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(answer));
  return (process: ReturnType<ChildProcessSpawner["Service"]["spawn"]>) =>
    Stream.unwrap(Effect.map(process, ({ stdout }) => stdout)).pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line !== ""),
      Stream.mapEffect((line) => decode(line)),
    );
};
