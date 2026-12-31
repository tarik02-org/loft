// The frames of yamux: a header of twelve bytes, and with data as many bytes behind it as that says.
// https://github.com/hashicorp/yamux/blob/master/spec.md

const HEADER = 12;
export const Type = { data: 0, window: 1, ping: 2, goAway: 3 } as const;
export const Flag = { syn: 1, ack: 2, fin: 4, rst: 8 } as const;

export interface Header {
  readonly version: number;
  readonly type: number;
  readonly flags: number;
  readonly id: number;
  /** Of data, how many bytes follow. Of anything else, a number that is meant by itself. */
  readonly length: number;
}

export const frame = (type: number, flags: number, id: number, length: number, body?: Uint8Array): Uint8Array => {
  const all = new Uint8Array(HEADER + (body?.length ?? 0));
  const view = new DataView(all.buffer);
  view.setUint8(1, type);
  view.setUint16(2, flags);
  view.setUint32(4, id);
  view.setUint32(8, length);
  if (body !== undefined) {
    all.set(body, HEADER);
  }
  return all;
};

/** What comes over the wire, in its order. */
type Piece =
  | { readonly _tag: "Header"; readonly header: Header }
  /** Some of the bytes that belong to the last header. */
  | { readonly _tag: "Body"; readonly header: Header; readonly bytes: Uint8Array; readonly isLast: boolean };

/** Takes frames apart, however the bytes come. Those of a body are handed on as they are there. */
export const makeFrames = () => {
  const held = new Uint8Array(HEADER);
  const view = new DataView(held.buffer);
  let filled = 0;
  /** What is still to come of a body. */
  let body: { readonly header: Header; left: number } | undefined;

  const headerFrom = (bytes: Uint8Array): Header | undefined => {
    held.set(bytes, filled);
    filled = (filled + bytes.length) % HEADER;
    return filled > 0
      ? undefined
      : {
          version: view.getUint8(0),
          type: view.getUint8(1),
          flags: view.getUint16(2),
          id: view.getUint32(4),
          length: view.getUint32(8),
        };
  };

  return function* take(bytes: Uint8Array): Generator<Piece> {
    for (let rest = bytes; rest.length > 0;) {
      const part = rest.subarray(0, body?.left ?? HEADER - filled);
      rest = rest.subarray(part.length);
      if (body !== undefined) {
        const { header } = body;
        body.left -= part.length;
        const isLast = body.left === 0;
        body = isLast ? undefined : body;
        yield { _tag: "Body", header, bytes: part, isLast };
        continue;
      }
      const header = headerFrom(part);
      if (header !== undefined) {
        body = header.type === Type.data && header.length > 0 ? { header, left: header.length } : undefined;
        yield { _tag: "Header", header };
      }
    }
  };
};
