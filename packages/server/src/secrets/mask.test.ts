import { expect, it } from "vite-plus/test";

import { makeLiveMask, makeMask, maskText } from "./mask.ts";

const TOKEN = "ghp_Abc/12+34?xyzQ";
const bytes = (text: string) => new TextEncoder().encode(text);

/** What is handed out for a text that comes in these pieces. */
const printed = (values: ReadonlyArray<string>, pieces: ReadonlyArray<string>) => {
  const mask = makeMask(values);
  const chunks = [];
  let offset = 0;
  for (const piece of pieces) {
    chunks.push(...mask.push({ bytes: bytes(piece), offset }));
    offset += bytes(piece).length;
  }
  chunks.push(...mask.end());
  return chunks;
};
const textOf = (chunks: ReturnType<typeof printed>) =>
  new TextDecoder().decode(Uint8Array.from(chunks.flatMap((chunk) => [...chunk.bytes])));

it("answers a live protocol immediately and masks a token across replies", () => {
  const mask = makeLiveMask(["yellow-token"]);
  expect(mask(bytes("ready\n"))).toEqual(bytes("read*\n"));
  expect(mask(bytes("ellow-token!"))).toEqual(bytes("***********!"));
  expect(mask(bytes("y" + "\n".repeat(65536)))).toBeUndefined();
});

it("hides a value wherever its output is split, and keeps every other byte in its place", () => {
  const text = `before ${TOKEN} after ghp_Abc/12 end`;
  const expected = `before ${"*".repeat(TOKEN.length)} after ghp_Abc/12 end`;
  for (let at = 0; at <= text.length; at += 1) {
    const chunks = printed([TOKEN], [text.slice(0, at), text.slice(at)]);
    expect(textOf(chunks)).toBe(expected);
    let next = 0;
    for (const chunk of chunks) {
      expect(chunk.offset).toBe(next);
      next += chunk.bytes.length;
    }
  }
  expect(textOf(printed([TOKEN], text.split("")))).toBe(expected);
});

it("hands out at once what cannot be the beginning of a value, and nothing that can", () => {
  const mask = makeMask([TOKEN]);
  const now = (text: string, offset: number) => textOf([...mask.push({ bytes: bytes(text), offset })]);
  expect(now("Building...\r\n", 0)).toBe("Building...\r\n");
  expect(now("got ghp_Abc", 13)).toBe("got ");
});

it("goes on after a restart from what was handed out", () => {
  const text = `one ${TOKEN} two`;
  const before = makeMask([TOKEN]).push({ bytes: bytes(text.slice(0, 12)), offset: 0 });
  const from = before.reduce((length, chunk) => length + chunk.bytes.length, 0);
  const after = makeMask([TOKEN]);
  const rest = [...after.push({ bytes: bytes(text.slice(from)), offset: from }), ...after.end()];
  expect(textOf([...before, ...rest])).toBe(`one ${"*".repeat(TOKEN.length)} two`);
});

it("hides a value in base64 wherever it is in what was encoded", () => {
  for (const around of ["", "u:", "me:", "bot:"]) {
    const whole = btoa(`${around}${TOKEN}`);
    for (const encoded of [whole, whole.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")]) {
      const seen = maskText([TOKEN], `Authorization: Basic ${encoded}\r\n`).slice(21);
      // What may be left of it are characters it shares with its neighbours.
      const left = seen
        .trim()
        .split("")
        .filter((character, index) => character !== "*" && index >= around.length * 1.34 + 1);
      expect(left.filter((character) => character !== "=").length).toBeLessThanOrEqual(1);
    }
  }
});

it("hides a value in a URL, in JSON and in hex", () => {
  const value = `a b"c/d(e)&${TOKEN}`;
  const spelled = [
    "a%20b%22c%2Fd(e)%26ghp_Abc%2F12%2B34%3FxyzQ",
    "a%20b%22c%2Fd%28e%29%26ghp_Abc%2F12%2B34%3FxyzQ",
    "a+b%22c%2Fd%28e%29%26ghp_Abc%2F12%2B34%3FxyzQ",
    "a%20b%22c%2fd%28e%29%26ghp_Abc%2f12%2b34%3fxyzQ",
    'a b\\"c/d(e)&ghp_Abc/12+34?xyzQ',
    "612062226 32f6428652926".replace(" ", "") + "6768705f4162632f31322b33343f78797a51",
  ];
  for (const text of spelled) {
    expect(maskText([value], `x=${text};`)).toBe(`x=${"*".repeat(text.length)};`);
  }
});

it("sees a value through colors and breaks of lines", () => {
  const colored = `TOKEN=\u001B[01;31mghp_\u001B[m\u001B[K${TOKEN.slice(4)}\r\n`;
  expect(textOf(printed([TOKEN], colored.split("")))).toBe(
    `TOKEN=\u001B[01;31m****\u001B[m\u001B[K${"*".repeat(TOKEN.length - 4)}\r\n`,
  );
  const long = "k3y".repeat(60);
  const wrapped = btoa(long).replace(/.{76}/g, "$&\r\n");
  expect(maskText([long], wrapped)).toBe(wrapped.replace(/[^\r\n]/g, "*"));
  // A title of the terminal is not text, but it is kept and shown too.
  expect(maskText([TOKEN], `\u001B]0;${TOKEN}\u0007`)).toBe(`\u001B]0;${"*".repeat(TOKEN.length)}\u0007`);
});

it("sees a value behind letters whose bytes could begin an escape sequence", () => {
  for (const before of ["Ключ Л", "М", "Щ:"]) {
    expect(maskText([TOKEN], `${before}${TOKEN}`)).toBe(`${before}${"*".repeat(TOKEN.length)}`);
  }
});

it("hides each line of a value that has several", () => {
  const value = "-----BEGIN KEY-----\nMIIBVgIBADANBgkq\nhkiG9w0BAQEFAASC\n-----END KEY-----";
  expect(maskText([value], "first: MIIBVgIBADANBgkq\r\n")).toBe(`first: ${"*".repeat(16)}\r\n`);
  const whole = value.replaceAll("\n", "\r\n");
  expect(maskText([value], whole)).toBe(whole.replace(/[^\r\n]/g, "*"));
});

it("hides most of a value whose output was cut off, and keeps the end of ordinary output", () => {
  expect(maskText([TOKEN], `got ${TOKEN.slice(0, -1)}`)).toBe(`got ${"*".repeat(TOKEN.length - 1)}`);
  expect(maskText([TOKEN], "a small dog")).toBe("a small dog");
});

it("hides also what it learns of while a command prints", () => {
  const mask = makeMask([]);
  const before = mask.push({ bytes: bytes(`${TOKEN} `), offset: 0 });
  mask.hide([TOKEN]);
  const after = mask.push({ bytes: bytes(`${TOKEN} end`), offset: TOKEN.length + 1 });
  expect(textOf([...before, ...after, ...mask.end()])).toBe(`${TOKEN} ${"*".repeat(TOKEN.length)} end`);
});
