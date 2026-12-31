import { expect, it } from "vite-plus/test";

import { makeEndFinder } from "./endMark.ts";

const NONCE = "n1";
const read = (chunks: ReadonlyArray<string>) => {
  let offset = 0;
  const seen = { text: "", offsets: Array<number>(), exitCode: Array<number>() };
  const find = makeEndFinder(NONCE, {
    output: (bytes, at) => {
      seen.offsets.push(at);
      expect(at).toBe(seen.text.length);
      seen.text += new TextDecoder().decode(bytes);
    },
    end: (exitCode) => seen.exitCode.push(exitCode),
  });
  for (const chunk of chunks) {
    const bytes = new TextEncoder().encode(chunk);
    find(bytes, offset);
    offset += bytes.length;
  }
  return seen;
};

const MARK = `\u001B]loft-end;${NONCE};137\u0007`;

it("finds the end wherever what came is cut in two, and nothing after it", () => {
  const all = `a \u001B[1mb\u001B[0m\u001B]loft${MARK}later`;
  for (let at = 0; at <= all.length; at += 1) {
    expect(read([all.slice(0, at), all.slice(at)])).toMatchObject({
      text: "a \u001B[1mb\u001B[0m\u001B]loft",
      exitCode: [137],
    });
  }
  expect(read(Array.from(all))).toMatchObject({ text: "a \u001B[1mb\u001B[0m\u001B]loft", exitCode: [137] });
});

it("leaves what only looks like it", () => {
  const other = MARK.replace(NONCE, "n2");
  expect(read([other, "x"])).toMatchObject({ text: `${other}x`, exitCode: [] });
});
