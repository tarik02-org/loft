import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** Asks a program that the app has brought along, which answers with lines of JSON. */
export const makeAsking = Effect.fnUntraced(function* <Answer>(
  program: string,
  answer: Schema.Codec<Answer, Schema.Json>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(answer));
  return (args: ReadonlyArray<string>) =>
    Stream.unwrap(Effect.map(spawner.spawn(ChildProcess.make(program, args)), ({ stdout }) => stdout)).pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line !== ""),
      Stream.mapEffect((line) => decode(line)),
    );
});
