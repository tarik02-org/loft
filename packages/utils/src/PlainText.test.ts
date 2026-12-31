import { expect, it } from "vite-plus/test";

import * as PlainText from "./PlainText.ts";

it.each([
  ["words", new TextEncoder().encode("Привіт"), "Привіт"],
  ["nothing", new Uint8Array(), ""],
  ["what is no UTF-8", Uint8Array.of(0xff, 0xfe), undefined],
  ["a zero byte", Uint8Array.of(97, 0, 98), undefined],
])("reads %s", (_what, bytes, text) => {
  expect(PlainText.of(bytes)).toBe(text);
});

/** Every byte there is, in no order: as compressed ones are. */
const NOISE = Uint8Array.from({ length: 1024 }, (_, at) => (at * 167 + 86) % 256);
const asText = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
it.each([
  ["bytes of a picture", asText(NOISE), true],
  ["zero bytes", "\0".repeat(100), true],
  ["words", "Привіт, world", false],
  ["colors of a terminal", "\u001B[1mopen\u001B[0m ".repeat(20), false],
  ["a few letters in another encoding", "The caf\uFFFD is open as ever. ".repeat(20), false],
  ["nothing", "", false],
])("tells %s from a text", (_what, text, isGarbled) => {
  expect(PlainText.isGarbled(text)).toBe(isGarbled);
});
