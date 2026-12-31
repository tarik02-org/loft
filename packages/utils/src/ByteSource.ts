import * as Bytes from "effect/Bytes";
import * as Stream from "effect/Stream";

/** Bytes somewhere, such as a file, read a piece at a time, so that they never have to be held as a whole. */
export interface ByteSource<E = never> {
  readonly size: number;
  /** Both have to be within its size. */
  readonly read: (offset: number, length: number) => Stream.Stream<Uint8Array, E>;
}

/** Those that are in memory anyway. */
export const fromBytes = (bytes: Uint8Array): ByteSource => ({
  size: bytes.length,
  read: (offset, length) => Stream.make(bytes.subarray(offset, offset + length)),
});

/** All of them. */
export const content = <E>(source: ByteSource<E>): Stream.Stream<Uint8Array, E> => source.read(0, source.size);

/** Cuts bytes, however they come, into parts of one size. Only the last may be smaller. */
export const inParts = <E, R>(bytes: Stream.Stream<Uint8Array, E, R>, size: number) =>
  bytes.pipe(
    Stream.mapAccum(
      () => ({ chunks: Array<Uint8Array>(), length: 0 }),
      (kept, chunk: Uint8Array) => {
        const parts: Array<Uint8Array> = [];
        let rest = chunk;
        while (kept.length + rest.length >= size) {
          const missing = size - kept.length;
          parts.push(Bytes.concat([...kept.chunks, rest.subarray(0, missing)]));
          rest = rest.subarray(missing);
          kept.chunks = [];
          kept.length = 0;
        }
        if (rest.length > 0) {
          kept.chunks.push(rest);
          kept.length += rest.length;
        }
        return [kept, parts] as const;
      },
      { onHalt: ({ chunks, length }) => (length === 0 ? [] : [Bytes.concat(chunks)]) },
    ),
  );
