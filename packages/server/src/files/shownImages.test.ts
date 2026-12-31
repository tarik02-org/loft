import { AttachmentId, MAX_IMAGE_SIZE } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import { NotFound } from "@loft/domain/error";
import { PIXEL } from "@loft/domain/testing/pixel";
import * as ByteSource from "@loft/utils/ByteSource";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeImages } from "../environments/fileTools.ts";
import { shownImages, validateImage } from "./shownImages.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

const VALID_GIF = fromBase64("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7");
const VALID_JPEG = fromBase64(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
);
const VALID_WEBP = fromBase64("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=");

const crc = (bytes: Uint8Array): number => {
  let sum = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      sum = (sum >>> 1) ^ (sum & 1 ? 0xed_b8_83_20 : 0);
    }
  }
  return (sum ^ 0xff_ff_ff_ff) >>> 0;
};

const uint32 = (...values: ReadonlyArray<number>): Uint8Array => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((value, index) => {
    view.setUint32(index * 4, value);
  });
  return new Uint8Array(view.buffer);
};

const concat = (...parts: ReadonlyArray<Uint8Array>): Uint8Array<ArrayBuffer> => {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
};

const pngChunk = (type: string, data: Uint8Array): Uint8Array => {
  const named = concat(utf8(type), data);
  return concat(uint32(data.length), named, uint32(crc(named)));
};

const PNG_SIG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const deflate = (raw: Uint8Array<ArrayBuffer>) =>
  Effect.promise(() => new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).bytes());

const makeIhdr = (width: number, height: number, colorType = 6) =>
  concat(uint32(width, height), Uint8Array.of(8, colorType, 0, 0, 0));

const variedRows8x8 = (): Uint8Array<ArrayBuffer> => {
  const rows = new Uint8Array(8 * (1 + 8 * 4));
  for (let y = 0; y < 8; y += 1) {
    for (let x = 1; x < 33; x += 1) {
      rows[y * 33 + x] = (x * 37 + y * 91) & 0xff;
    }
  }
  return rows;
};

const makePng8x8 = Effect.fnUntraced(function* (options?: {
  readonly truncateIdatTo?: number;
  readonly rawRows?: Uint8Array<ArrayBuffer>;
  readonly badIdatCrc?: boolean;
  readonly omitIend?: boolean;
}) {
  const packed = yield* deflate(options?.rawRows ?? variedRows8x8());
  const payload = options?.truncateIdatTo === undefined ? packed : packed.subarray(0, options.truncateIdatTo);
  const idat = pngChunk("IDAT", payload);
  if (options?.badIdatCrc === true) {
    idat[idat.length - 1] = (idat[idat.length - 1] ?? 0) ^ 0xff;
  }
  return concat(
    PNG_SIG,
    pngChunk("IHDR", makeIhdr(8, 8)),
    idat,
    ...(options?.omitIend === true ? [] : [pngChunk("IEND", new Uint8Array())]),
  );
});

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
      const images = yield* makeImages;
      const png8x8 = yield* makePng8x8();
      expect(yield* validateImage(images, PIXEL)).toBe("image/png");
      expect(yield* validateImage(images, png8x8)).toBe("image/png");
      expect(yield* validateImage(images, VALID_JPEG)).toBe("image/jpeg");
      expect(yield* validateImage(images, VALID_GIF)).toBe("image/gif");
      expect(yield* validateImage(images, VALID_WEBP)).toBe("image/webp");
    }),
  );

  it.effect("rejects PNGs with valid 8x8 IHDR but truncated or corrupt pixel data", () =>
    Effect.gen(function* () {
      const images = yield* makeImages;
      const truncatedZlib = yield* makePng8x8({ truncateIdatTo: 6 });
      const shortPixels = yield* makePng8x8({ rawRows: new Uint8Array(10) });
      const badCrc = yield* makePng8x8({ badIdatCrc: true });
      const missingIend = yield* makePng8x8({ omitIend: true });
      const badFilterRows = variedRows8x8();
      badFilterRows[0] = 99;
      const badFilter = yield* makePng8x8({ rawRows: badFilterRows });
      const cutAfterIhdr = (yield* makePng8x8()).subarray(0, 35);

      for (const broken of [truncatedZlib, shortPixels, badCrc, missingIend, badFilter, cutAfterIhdr]) {
        expect(yield* validateImage(images, broken)).toBeUndefined();
      }
    }),
  );

  it.effect("rejects truncated JPEG, GIF, WebP, empty files, non-images, and oversized bomb headers", () =>
    Effect.gen(function* () {
      const images = yield* makeImages;
      const bombIhdr = concat(
        PNG_SIG,
        pngChunk("IHDR", makeIhdr(50_000, 50_000)),
        pngChunk("IDAT", yield* deflate(new Uint8Array(10))),
        pngChunk("IEND", new Uint8Array()),
      );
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
});

describe("shownImages", () => {
  it.effect("omits corrupt images into undecodable while keeping valid ones and correcting mismatched MIME types", () =>
    Effect.gen(function* () {
      const images = yield* makeImages;
      const truncatedPng = yield* makePng8x8({ truncateIdatTo: 6 });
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
