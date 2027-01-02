import type * as Tool from "@loft/engine/Tool";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import * as ByteSource from "@loft/utils/ByteSource";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const Place = Schema.Struct({ at: Schema.optionalKey(Schema.String), path: Schema.NonEmptyString });
export type Place = typeof Place.Type;

export const To = {
  to: Schema.optionalKey(
    Place.annotate({
      description:
        "A file for the picture, as for `write`: for the `files` of a pull request, say. More than one become `name-2.png` and so on.",
    }),
  ),
};

/** `shots/page.png` for the first, then `shots/page-2.png`. */
const numbered = (path: string, index: number): string => {
  const name = PosixPath.name(path);
  const [, begin = name, end = ""] = /^(.+)(\.[^.]+)$/.exec(name) ?? [];
  return index === 0 ? path : `${path.slice(0, -name.length)}${begin}-${index + 1}${end}`;
};

/** Puts the pictures of an answer into files, and says into which. */
export const makeKeeping = Effect.fn("makeKeeping")(function* () {
  const { put } = yield* ProjectFiles;

  return Effect.fnUntraced(function* (
    images: ReadonlyArray<Tool.Image>,
    { at, path }: Place,
    { callId }: Pick<Tool.ToolCall, "callId">,
  ) {
    return yield* Effect.forEach(images, ({ bytes }, index) => {
      const file = { at, path: numbered(path, index) };
      return Effect.as(put(file, ByteSource.fromBytes(bytes), callId), file.path);
    });
  });
});
