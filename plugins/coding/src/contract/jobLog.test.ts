import { expect, it } from "vite-plus/test";

import { makeLogReader, piecesOf } from "./jobLog.ts";
import type { LogLine, LogWanted } from "./jobLog.ts";

const meaning = (text: string): LogLine => ({
  text,
  isError: text.startsWith("ERROR"),
  isAfterwards: text.startsWith("cleanup"),
});
const read = (log: string, wanted: Partial<LogWanted> = {}, chunk = log.length) => {
  const reader = makeLogReader({ room: 1000, ...wanted }, meaning);
  for (let at = 0; at < log.length; at += chunk) {
    reader.push(log.slice(at, at + chunk));
  }
  return reader.read();
};
const lines = (count: number, name: string) => Array.from({ length: count }, (_, index) => `${name} ${index + 1}`);
const shownOf = (log: Parameters<typeof piecesOf>[0]) =>
  piecesOf(log)
    .map(({ text }) => text)
    .join("\n");

it("shows what comes before the last error, and not the end behind it", () => {
  const log = [...lines(500, "test"), "it broke", "ERROR 1", ...lines(500, "database")].join("\n");
  const found = read(log);
  expect(found).toMatchObject({ shows: "failure", total: 1002 });
  expect(shownOf(found)).toContain("test 500\nit broke\nERROR 1");
  expect(shownOf(found)).not.toContain("database 500");
});

it("shows the first error too, where much was printed between it and the last", () => {
  const found = read(
    [...lines(300, "a"), "why", "ERROR first", ...lines(900, "b"), "ERROR last", ...lines(300, "c")].join("\n"),
  );
  const [first, last, ...others] = piecesOf(found).map(({ text }) => text);
  expect(first).toContain("why\nERROR first\nb 1\n");
  expect(last).toContain("b 900\nERROR last");
  expect(others).toEqual([]);
});

it("shows the first error also behind lines that are too long to be shown with it", () => {
  const found = read([...lines(20, "x".repeat(200)), "ERROR first", ...lines(900, "b"), "ERROR last"].join("\n"));
  expect(shownOf(found)).toContain("ERROR first");
});

it("leaves out what a host does before it says that the job failed", () => {
  const found = read(["it broke", ...lines(200, "cleanup"), "ERROR last"].join("\n"));
  expect(shownOf(found)).toBe("it broke\nERROR last");
});

it("shows the end where nothing failed", () => {
  const found = read([...lines(500, "test"), "done"].join("\n"));
  expect(found.shows).toBe("end");
  expect(shownOf(found)).toMatch(/test 500\ndone$/);
});

it("finds words with what is around them, and says from where to go on once there is no room", () => {
  const log = lines(300, "Test").join("\n");
  expect(read(log, { text: "TEST 150" })).toMatchObject({ found: 1, next: undefined });
  expect(shownOf(read(log, { text: "TEST 150" }))).toBe(lines(153, "Test").slice(146).join("\n"));
  const first = read(log, { text: "0" });
  const second = read(log, { text: "0", from: first.next });
  expect(first.next).toBeGreaterThan(1);
  expect(second.lines.map(({ at }) => at)).toContain(first.next);
});

it("goes on from a line to the end without leaving one out", () => {
  const log = lines(300, "test").join("\n");
  const seen: Array<string> = [];
  for (let from: number | undefined = 1; from !== undefined;) {
    const part = read(log, { from });
    seen.push(...part.lines.map(({ text }) => text));
    from = part.next;
  }
  expect(seen.join("\n")).toBe(log);
});

it("reads the same however the log comes in, and never shows more than there is room for", () => {
  const log = `${[...lines(200, "test"), "y".repeat(5000), "ERROR 1", ...lines(200, "after")].join("\n")}\n`;
  const whole = read(log);
  expect(read(log, {}, 7)).toEqual(whole);
  expect(whole.total).toBe(402);
  expect(shownOf(whole).length).toBeLessThanOrEqual(1000);
  expect(shownOf(whole)).toContain("ERROR 1");
});

it("keeps the host's colors and section marks only for the app", () => {
  const raw = "section_start:123:test\r\x1b[0K\x1b[32mTests";
  const run = (forDisplay: boolean) => {
    const reader = makeLogReader({ room: 1000, forDisplay }, () => ({ text: "Tests", isError: false }));
    reader.push(raw);
    return shownOf(reader.read());
  };
  expect(run(false)).toBe("Tests");
  expect(run(true)).toBe(raw);
});

it("keeps the last update when a progress bar exceeds the line budget", () => {
  const reader = makeLogReader({ room: 20_000, forDisplay: true }, () => ({ text: "download failed", isError: false }));
  reader.push(`${"loading\r".repeat(300)}download failed`);
  expect(shownOf(reader.read())).toBe("download failed");
});
