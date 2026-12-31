import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { LONGEST_PICTURE } from "@loft/domain/Provider";

/** In pixels each way: three times the largest that a mark is shown. */
const SIDE = 96;
/** What a browser can be asked to open without a wait. */
const LARGEST = 10_000_000;

/** Where a picture of that size stands in the square, whole and in the middle. One without a size of its own fills it. */
export const placeIn = (width: number, height: number) => {
  const scale = width > 0 && height > 0 ? Math.min(SIDE / width, SIDE / height) : 0;
  const [wide, high] = scale === 0 ? [SIDE, SIDE] : [width * scale, height * scale];
  return { x: (SIDE - wide) / 2, y: (SIDE - high) / 2, width: wide, height: high };
};

class NoPicture extends Schema.TaggedError<NoPicture>()("NoPicture", { message: Schema.String }) {}

const drawn = (image: HTMLImageElement) => {
  const canvas = document.createElement("canvas");
  canvas.width = SIDE;
  canvas.height = SIDE;
  const pen = canvas.getContext("2d");
  if (pen === null) {
    return Effect.fail(new NoPicture({ message: "Your browser can't draw this image." }));
  }
  pen.imageSmoothingQuality = "high";
  const { x, y, width, height } = placeIn(image.naturalWidth, image.naturalHeight);
  pen.drawImage(image, x, y, width, height);
  const [, png = ""] = canvas.toDataURL("image/png").split(",");
  return png.length > LONGEST_PICTURE
    ? Effect.fail(new NoPicture({ message: "This image is too detailed for an icon." }))
    : Effect.succeed(png);
};

/**
 * A picture that a person chose, drawn anew as a small PNG in Base64: so of an SVG nothing is left that could run or load
 * something, and of a photo nothing that says where it was taken.
 */
export const pictureOf = (file: Blob): Effect.Effect<string, NoPicture> =>
  file.size > LARGEST
    ? Effect.fail(new NoPicture({ message: "This image is too large. Choose one of up to 10 MB." }))
    : Effect.acquireUseRelease(
        Effect.sync(() => URL.createObjectURL(file)),
        (address) => {
          const image = new Image();
          image.src = address;
          return Effect.tryPromise({
            try: () => image.decode(),
            catch: () => new NoPicture({ message: "Your browser can't open this as an image." }),
          }).pipe(Effect.andThen(Effect.suspend(() => drawn(image))));
        },
        (address) =>
          Effect.sync(() => {
            URL.revokeObjectURL(address);
          }),
      );
