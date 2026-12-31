import * as Effect from "effect/Effect";

const [WIDTH, HEIGHT] = [500, 400];

const numbers = (...values: ReadonlyArray<number>): Uint8Array => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((value, index) => {
    view.setUint32(index * 4, value);
  });
  return new Uint8Array(view.buffer);
};
const together = (...parts: ReadonlyArray<Uint8Array>): Uint8Array<ArrayBuffer> => {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
};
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
const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const named = together(new TextEncoder().encode(type), data);
  return together(numbers(data.length), named, numbers(crc(named)));
};

/** The lines of a picture in which nothing repeats, so that it stays as large as a photo. */
const noise = (): Uint8Array<ArrayBuffer> => {
  const lines = new Uint8Array(HEIGHT * (1 + WIDTH * 3));
  let last = 1;
  for (let at = 0; at < lines.length; at += 1) {
    last = (last * 48_271) % 0x7f_ff_ff_ff;
    lines[at] = at % (1 + WIDTH * 3) === 0 ? 0 : last;
  }
  return lines;
};

/** A PNG of 600 KB, as pictures of tools often are: some programs lose one that is larger than they like. */
export const photo: Effect.Effect<Uint8Array> = Effect.map(
  Effect.promise(() =>
    new Response(new Blob([noise()]).stream().pipeThrough(new CompressionStream("deflate"))).bytes(),
  ),
  (packed) =>
    together(
      Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
      chunk("IHDR", together(numbers(WIDTH, HEIGHT), Uint8Array.of(8, 2, 0, 0, 0))),
      chunk("IDAT", packed),
      chunk("IEND", new Uint8Array()),
    ),
);
