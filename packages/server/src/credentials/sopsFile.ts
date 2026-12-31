import { gcm } from "@noble/ciphers/aes.js";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Base64 from "effect/encoding/Base64";
import * as Yaml from "effect/encoding/Yaml";

// Files of `sops`: each has one key for all its values, and that key in itself, encrypted for whoever may open it.

/** Shorter ones are words as `production` is one, and hiding them would spoil what a command prints. */
const SHORTEST = 8;
/** Each is looked for in all that the command prints. */
const MOST = 500;

/** Without breaks of lines, which each format writes in its own way. */
export const flat = (text: string) => text.replaceAll(String.raw`\n`, "").replaceAll(/\s+/g, "");

/** One line of the encrypted key that no other key has, for a search. */
export const lineToFind = (encrypted: string): string | undefined =>
  // The first says of what kind it is, and the last may be of one letter.
  encrypted
    .split("\n")
    .map((line) => line.trim())
    .findLast((line) => /^[A-Za-z0-9+/]{64}$/.test(line));

/** Whether a file has this very key in it. */
export const hasKey = (file: string, encrypted: string): boolean => flat(file).includes(flat(encrypted));

const ENCRYPTED = /^ENC\[AES256_GCM,data:([^,]*),iv:([^,]*),tag:([^,]*),type:(\w+)\]$/;

/** A value with what it is bound to: where it stands in the file. */
interface Sealed {
  readonly text: string;
  readonly places: ReadonlyArray<string>;
}

const sealedIn = (node: unknown, path: ReadonlyArray<string>): ReadonlyArray<Sealed> => {
  if (typeof node === "string") {
    return [{ text: node, places: [`${path.join(":")}:`] }];
  }
  if (Array.isArray(node)) {
    return node.flatMap((one) => sealedIn(one, path));
  }
  return Predicate.isObject(node)
    ? Object.entries(node).flatMap(([key, value]) =>
        path.length === 0 && key === "sops" ? [] : sealedIn(value, [...path, key]),
      )
    : [];
};

/** `KEY=…` in files of variables, and `key = …` below `[section]` in those of settings. */
const sealedInLines = (file: string): ReadonlyArray<Sealed> => {
  let section = "DEFAULT";
  return file.split("\n").flatMap((line) => {
    section = /^\[(.+)\]\s*$/.exec(line)?.[1] ?? section;
    const [, key, text] = /^\s*([^\s=#;]+)\s*=\s*(ENC\[.*\])\s*$/.exec(line) ?? [];
    return key === undefined || text === undefined ? [] : [{ text, places: [`${key}:`, `${section}:${key}:`] }];
  });
};

const open = (key: Uint8Array, { text, places }: Sealed): string | undefined => {
  const [, data = "", iv = "", tag = "", type] = ENCRYPTED.exec(text) ?? [];
  if (type !== "str" && type !== "bytes") {
    return undefined;
  }
  const parts = Result.all([Base64.decode(iv), Base64.decode(data), Base64.decode(tag)]);
  if (Result.isFailure(parts)) {
    return undefined;
  }
  const [nonce, sealed, mark] = parts.success;
  const whole = new Uint8Array([...sealed, ...mark]);
  for (const place of places) {
    const opened = Result.try(() => gcm(key, nonce, new TextEncoder().encode(place)).decrypt(whole));
    if (Result.isSuccess(opened)) {
      return new TextDecoder().decode(opened.success);
    }
  }
  return undefined;
};

/** What a command that opens the file must not show: its values, and each line of a longer one. */
export const secretsIn = (file: string, key: Uint8Array): ReadonlyArray<string> => {
  // JSON is YAML too, and a file of it may have several documents.
  const documents = Result.getOrElse(Yaml.parseAll(file), () => []);
  const sealed = documents.some(Predicate.isObject)
    ? documents.flatMap((one) => sealedIn(one, []))
    : sealedInLines(file);
  const values = sealed.flatMap((one) => open(key, one) ?? []);
  const all = values.flatMap((value) => [value, ...value.split("\n")].map((line) => line.trim()));
  return [...new Set(all)].filter(({ length }) => length >= SHORTEST).slice(0, MOST);
};
