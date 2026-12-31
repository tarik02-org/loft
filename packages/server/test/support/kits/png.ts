import * as Effect from "effect/Effect";

const utf8 = (text: string) => new TextEncoder().encode(text);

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

export interface PngOptions {
  readonly width?: number;
  readonly height?: number;
  /** PNG color type: 0 = grayscale (1 Bpp), 6 = RGBA (4 Bpp). */
  readonly colorType?: 0 | 6;
  readonly rawRows?: Uint8Array<ArrayBuffer>;
  readonly varied?: boolean;
  /** Slice the deflated IDAT stream; negative values drop that many trailing bytes. */
  readonly sliceIdat?: number;
  readonly badIdatCrc?: boolean;
  readonly corruptAdler32?: boolean;
  readonly omitIend?: boolean;
}

/** Builds a valid or deliberately malformed PNG for tests. */
export const makePng = Effect.fnUntraced(function* (options: PngOptions = {}) {
  const width = options.width ?? 8;
  const height = options.height ?? 8;
  const colorType = options.colorType ?? 6;
  const channels = colorType === 6 ? 4 : 1;
  const stride = 1 + width * channels;
  const raw = options.rawRows ?? new Uint8Array(height * stride);
  if (options.rawRows === undefined && options.varied === true) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 1; x < stride; x += 1) {
        raw[y * stride + x] = (x * 37 + y * 91) & 0xff;
      }
    }
  }
  const packed = yield* deflate(raw);
  const payload = new Uint8Array(
    options.sliceIdat === undefined
      ? packed
      : options.sliceIdat < 0
        ? packed.subarray(0, Math.max(0, packed.length + options.sliceIdat))
        : packed.subarray(0, options.sliceIdat),
  );
  if (options.corruptAdler32 === true && payload.length > 0) {
    payload[payload.length - 1] = (payload[payload.length - 1] ?? 0) ^ 0xff;
  }
  const idat = pngChunk("IDAT", payload);
  if (options.badIdatCrc === true) {
    idat[idat.length - 1] = (idat[idat.length - 1] ?? 0) ^ 0xff;
  }
  const ihdr = concat(uint32(width, height), Uint8Array.of(8, colorType, 0, 0, 0));
  return concat(
    PNG_SIG,
    pngChunk("IHDR", ihdr),
    idat,
    ...(options.omitIend === true ? [] : [pngChunk("IEND", new Uint8Array())]),
  );
});
