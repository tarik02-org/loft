import type { Answered, Image } from "@loft/engine/Tool";
import * as Base64 from "effect/encoding/Base64";

import type { Content } from "./SessionRows.ts";

/**
 * In bytes: Antigravity shows its model no image of a tool that has more than 10,240, and says nothing of that. It takes
 * larger ones with a message.
 */
const LARGEST = 10_240;
const isLarge = ({ bytes }: Image): boolean => bytes.length > LARGEST;

export const imageBlock = ({ mimeType, bytes }: Image): Content[number] => ({
  type: "image",
  mimeType,
  data: Base64.encode(bytes),
});

export const FROM_LOFT = "[From Loft, and not from the person:";

/** An answer without the images that the program would lose, and a message that has them. */
export const withoutLarge = (
  tool: string,
  { output: { images = [], ...output }, isError }: Answered,
): { readonly answered: Answered; readonly message: Content } => {
  const large = images.filter(isLarge);
  const small = images.filter((image) => !isLarge(image));
  const [what, comes] = large.length === 1 ? ["The image", "comes"] : [`${large.length} images`, "come"];
  return large.length === 0
    ? { answered: { output: { ...output, images }, isError }, message: [] }
    : {
        answered: {
          output: {
            ...output,
            text: `${output.text}\n\n[${what} of this ${comes} in a message right behind it]`,
            ...(small.length === 0 ? {} : { images: small }),
          },
          isError,
        },
        message: [{ type: "text", text: `${FROM_LOFT} what \`${tool}\` has answered with]` }, ...large.map(imageBlock)],
      };
};
