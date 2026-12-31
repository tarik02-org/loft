import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { PROGRAMS } from "../../../src/environments/ProgramFiles.ts";
import { connect } from "../loft/apiServer.ts";

/** In the place of the program `loft`: it says something, and then again whatever it is told. */
const STAND_IN = `#!/bin/sh
case "$3" in
  --check) case "$0" in *"$4"*) exit 0 ;; *) exit 1 ;; esac ;;
esac
echo "a word for the person" >&2
printf 'SSH '
exec cat
`;
/** A folder for `LOFT_LINK_DIR` that has it for each system. */
export const makeStandIns = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectory();
  for (const name of Object.values(PROGRAMS.loft.files)) {
    yield* fs.writeFileString(`${folder}/${name}`, STAND_IN);
  }
  return folder;
});

const decodeWord = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ _tag: Schema.String, words: Schema.String })),
);
/** A connection as `loft ssh` has it: what came of bytes, of words for the person, and whether it is over. */
export const visit = Effect.fnUntraced(function* (host: string, name: string, headers: Record<string, string>) {
  const socket = yield* Effect.fromNullishOr(yield* connect(`ws://${host}/api/cli/ssh/${name}`, headers));
  socket.binaryType = "arraybuffer";
  const seen = { bytes: "", words: Array<string>(), isOver: false };
  socket.addEventListener("message", ({ data }) => {
    if (typeof data === "string") {
      const { _tag, words } = decodeWord(data);
      seen.words.push(`${_tag}: ${words}`);
    } else {
      seen.bytes += new TextDecoder().decode(data);
    }
  });
  socket.addEventListener("close", () => {
    seen.isOver = true;
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      socket.close();
    }),
  );
  return { socket, seen };
});
export type Seen = Effect.Success<ReturnType<typeof visit>>["seen"];
export const until = (seen: Seen, what: string, is: (seen: Seen) => boolean) =>
  Effect.sync(() => ({ ...seen })).pipe(waitUntil(what, is));
/** The server in the environment has answered, or it is over before that. */
export const answered = (seen: Seen) =>
  until(seen, "the server there", ({ bytes, isOver }) => bytes === "SSH " || isOver);
