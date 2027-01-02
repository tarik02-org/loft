import { AttachmentId, MAX_IMAGE_SIZE } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import { NotFound } from "@loft/domain/error";
import { PIXEL } from "@loft/domain/testing/pixel";
import * as ByteSource from "@loft/utils/ByteSource";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeImages } from "../environments/fileTools.ts";
import type { Images } from "../environments/fileTools.ts";
import { makePng } from "../../test/support/kits/png.ts";
import { shownImages, validateImage } from "./shownImages.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

const VALID_GIF = fromBase64("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7");
const VALID_JPEG = fromBase64(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
);
const VALID_WEBP = fromBase64("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=");

const attachmentOf = (id: string, name: string, mimeType: string, bytes: Uint8Array): Attachment => ({
  id: AttachmentId.make(id),
  name,
  mimeType,
  size: bytes.length,
});

const storeOf = (entries: ReadonlyArray<readonly [AttachmentId, ByteSource.ByteSource]>) => {
  const map = new Map(entries);
  return {
    open: (id: AttachmentId) => {
      const source = map.get(id);
      return source === undefined
        ? Effect.fail(new NotFound({ entity: "Attachment", id }))
        : Effect.succeed({ ...source, version: "1" });
    },
  };
};

describe("validateImage", () => {
  it.effect("accepts valid PNG, JPEG, GIF, and WebP images", () =>
    Effect.gen(function* () {
      const images = yield* makeImages();
      const png8x8 = yield* makePng({ varied: true });
      expect(yield* validateImage(images, PIXEL)).toBe("image/png");
      expect(yield* validateImage(images, png8x8)).toBe("image/png");
      expect(yield* validateImage(images, VALID_JPEG)).toBe("image/jpeg");
      expect(yield* validateImage(images, VALID_GIF)).toBe("image/gif");
      expect(yield* validateImage(images, VALID_WEBP)).toBe("image/webp");
    }),
  );

  it.effect("rejects PNGs with valid 8x8 IHDR but truncated or corrupt pixel data", () =>
    Effect.gen(function* () {
      const images = yield* makeImages();
      const truncatedZlib = yield* makePng({ varied: true, sliceIdat: 6 });
      const truncatedTrailer = yield* makePng({ varied: true, sliceIdat: -5 });
      const badAdler32 = yield* makePng({ varied: true, corruptAdler32: true });
      const shortPixels = yield* makePng({ rawRows: new Uint8Array(10) });
      const badCrc = yield* makePng({ varied: true, badIdatCrc: true });
      const missingIend = yield* makePng({ varied: true, omitIend: true });
      const badFilterRows = new Uint8Array(8 * 33);
      badFilterRows[0] = 99;
      const badFilter = yield* makePng({ rawRows: badFilterRows });
      const cutAfterIhdr = (yield* makePng({ varied: true })).subarray(0, 35);

      for (const broken of [
        truncatedZlib,
        truncatedTrailer,
        badAdler32,
        shortPixels,
        badCrc,
        missingIend,
        badFilter,
        cutAfterIhdr,
      ]) {
        expect(yield* validateImage(images, broken)).toBeUndefined();
      }
    }),
  );

  it.effect("rejects truncated JPEG, GIF, WebP, empty files, non-images, and oversized bomb headers", () =>
    Effect.gen(function* () {
      const images = yield* makeImages();
      const bombIhdr = yield* makePng({ width: 50_000, height: 50_000, rawRows: new Uint8Array(10) });
      const cases = [
        VALID_JPEG.subarray(0, VALID_JPEG.length - 2),
        VALID_JPEG.subarray(0, VALID_JPEG.length - 10),
        VALID_GIF.subarray(0, VALID_GIF.length - 5),
        VALID_WEBP.subarray(0, VALID_WEBP.length - 5),
        new Uint8Array(0),
        utf8("not an image"),
        bombIhdr,
      ];
      for (const broken of cases) {
        expect(yield* validateImage(images, broken)).toBeUndefined();
      }
    }),
  );

  it.effect("rejects images whose headers fail dimension parsing before invoking the decoder", () =>
    Effect.gen(function* () {
      let prepared = 0;
      const recording: Images = {
        prepare: () => {
          prepared += 1;
          return Promise.resolve({ data: "", mimeType: "image/jpeg" });
        },
      };
      // Malformed APP1 length before a 9000x9000 SOF0 frame makes header parsing fail and must reject before decode.
      const malformedExifJpeg = Uint8Array.of(
        0xff,
        0xd8,
        0xff,
        0xe1,
        0x00,
        0x01,
        0xff,
        0xc0,
        0x00,
        0x0b,
        0x08,
        0x23,
        0x28,
        0x23,
        0x28,
        0x01,
        0x01,
        0x11,
        0x00,
        0xff,
        0xd9,
      );
      expect(yield* validateImage(recording, malformedExifJpeg)).toBeUndefined();
      expect(prepared).toBe(0);
    }),
  );
});

describe("shownImages", () => {
  it.effect("omits corrupt images into undecodable while keeping valid ones and correcting mismatched MIME types", () =>
    Effect.gen(function* () {
      const images = yield* makeImages();
      const truncatedPng = yield* makePng({ varied: true, sliceIdat: 6 });
      const bad = attachmentOf("bad", "corrupt.png", "image/png", truncatedPng);
      const good = attachmentOf("good", "pixel.png", "image/png", PIXEL);
      const mislabeled = attachmentOf("mis", "photo.png", "image/png", VALID_JPEG);
      const plain = attachmentOf("txt", "notes.txt", "text/plain", utf8("hello"));
      const gone = attachmentOf("gone", "gone.png", "image/png", PIXEL);
      const grown = attachmentOf("grown", "grown.png", "image/png", PIXEL);

      const result = yield* shownImages(
        storeOf([
          [bad.id, ByteSource.fromBytes(truncatedPng)],
          [good.id, ByteSource.fromBytes(PIXEL)],
          [mislabeled.id, ByteSource.fromBytes(VALID_JPEG)],
          [plain.id, ByteSource.fromBytes(utf8("hello"))],
          [grown.id, { size: MAX_IMAGE_SIZE + 1, read: () => ByteSource.fromBytes(PIXEL).read(0, 1) }],
        ]),
        images,
        [bad, good, mislabeled, plain, gone, grown],
      );

      expect(result.images).toEqual([
        { id: good.id, mimeType: "image/png", bytes: PIXEL },
        { id: mislabeled.id, mimeType: "image/jpeg", bytes: VALID_JPEG },
      ]);
      expect([...result.undecodable]).toEqual([bad.id]);
    }),
  );
});
