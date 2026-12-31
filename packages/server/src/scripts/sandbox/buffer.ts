import type { Given } from "./given.ts";

/** `Buffer`. The library of that name has all of Node's, and would be read anew for each script. */
export function installBuffer({ install }: Given) {
  const PIECE = 8192;
  /** A character for each byte. */
  const latinOf = (bytes: Uint8Array) => {
    let text = "";
    for (let at = 0; at < bytes.length; at += PIECE) {
      text += String.fromCharCode(...bytes.subarray(at, at + PIECE));
    }
    return text;
  };
  const bytesOfLatin = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0) & 255);
  const encoded = (text: string, encoding: string): Uint8Array => {
    switch (encoding.toLowerCase()) {
      case "utf8":
      case "utf-8":
        return new TextEncoder().encode(text);
      case "hex":
        return Uint8Array.from(/^(?:[\da-f]{2})*/i.exec(text)?.[0].match(/../g) ?? [], (byte) => parseInt(byte, 16));
      case "base64":
      case "base64url":
        return bytesOfLatin(
          atob(
            text
              .replaceAll("-", "+")
              .replaceAll("_", "/")
              .replaceAll(/[^A-Za-z\d+/]/g, ""),
          ),
        );
      case "latin1":
      case "binary":
      case "ascii":
        return bytesOfLatin(text);
      default:
        throw new TypeError(`Unknown encoding: ${encoding}. There are utf8, hex, base64, base64url and latin1.`);
    }
  };

  /** The part of Node's that turns bytes into text and back. */
  class Buffer extends Uint8Array {
    static override from(given: unknown, more?: unknown, length?: unknown): Buffer {
      if (typeof given === "string") {
        return new Buffer(encoded(given, typeof more === "string" ? more : "utf8"));
      }
      if (given instanceof ArrayBuffer) {
        return new Buffer(given, Number(more ?? 0), length === undefined ? undefined : Number(length));
      }
      // What its `toJSON` makes.
      if (typeof given === "object" && given !== null && "data" in given && Array.isArray(given.data)) {
        return new Buffer(given.data);
      }
      if (typeof given === "object" && given !== null) {
        // SAFETY: an array takes anything that is like one, and makes 0 of what is no number.
        return new Buffer(given as ArrayLike<number>);
      }
      throw new TypeError("Buffer.from takes a string, an array of bytes, or a buffer");
    }
    static alloc(size: number, fill: number | string = 0) {
      const made = new Buffer(size);
      const bytes = typeof fill === "string" ? encoded(fill, "utf8") : Uint8Array.of(fill);
      return bytes.length === 0 ? made : made.map((_, index) => bytes[index % bytes.length] ?? 0);
    }
    static concat(all: ReadonlyArray<Uint8Array>, most?: number) {
      const whole = new Buffer(all.reduce((sum, { length }) => sum + length, 0));
      let at = 0;
      for (const bytes of all) {
        whole.set(bytes, at);
        at += bytes.length;
      }
      return most === undefined ? whole : whole.subarray(0, most);
    }
    static isBuffer(value: unknown) {
      return value instanceof Buffer;
    }
    static byteLength(value: string | ArrayBuffer | Uint8Array, encoding = "utf8") {
      return typeof value === "string" ? encoded(value, encoding).length : value.byteLength;
    }
    override toString(encoding = "utf8", start = 0, end = this.length) {
      const bytes = this.subarray(start, end);
      switch (encoding.toLowerCase()) {
        case "utf8":
        case "utf-8":
          return new TextDecoder().decode(bytes);
        case "hex":
          return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
        case "base64":
          return btoa(latinOf(bytes));
        case "base64url":
          return btoa(latinOf(bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
        case "latin1":
        case "binary":
        case "ascii":
          return latinOf(bytes);
        default:
          throw new TypeError(`Unknown encoding: ${encoding}. There are utf8, hex, base64, base64url and latin1.`);
      }
    }
    equals(other: Uint8Array) {
      return this.length === other.length && this.every((byte, index) => byte === other[index]);
    }
    toJSON() {
      return { type: "Buffer", data: Array.from(this) };
    }
  }

  install({ Buffer });
}
