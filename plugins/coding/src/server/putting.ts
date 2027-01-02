import { IMAGE_BEGIN, imageTypeOf } from "@loft/domain/Attachment";
import type { ImageType } from "@loft/domain/Attachment";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import { Accounts } from "../contract/Accounts.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { LARGEST_READ } from "./pictures.ts";
import { refused } from "./usable.ts";

const ENDINGS: Readonly<Record<ImageType, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
/** What hosts and addresses take as it is. */
export const nameFor = (path: string, type: ImageType) => {
  const plain = PosixPath.name(path)
    .replace(/\.[^.]*$/, "")
    .replaceAll(/[^A-Za-z0-9_-]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 100);
  return `${plain === "" ? "picture" : plain}.${ENDINGS[type]}`;
};

/** Puts a picture of the person on the host that their text goes to. */
export const makePutting = Effect.fn("makePutting")(function* () {
  const accounts = yield* Accounts;

  return Effect.fn("Pictures.put")(function* (
    { accountId, repository, number }: ItemRef,
    { name, bytes }: { readonly name: string; readonly bytes: Uint8Array },
  ) {
    const type = imageTypeOf(bytes.subarray(0, IMAGE_BEGIN));
    if (type === undefined) {
      return yield* refused("Only PNG, JPEG, GIF and WebP pictures can go there.");
    }
    return yield* accounts.ask(
      accountId,
      Effect.fnUntraced(function* ({ uploads, forge }, host) {
        if (uploads === undefined) {
          return yield* refused(`Loft can't put pictures on ${forge.name}.`);
        }
        const at = { ...host, repository, number };
        const { largest = LARGEST_READ } = yield* uploads.terms(at);
        if (bytes.length > Math.min(largest, LARGEST_READ)) {
          return yield* refused(
            `The picture has ${FileSize.say(bytes.length)}, and only up to ${FileSize.say(Math.min(largest, LARGEST_READ))} can go there.`,
          );
        }
        return yield* uploads.put(at, { name: nameFor(name, type), type, bytes });
      }),
    );
  });
});
