import { expect, it } from "vite-plus/test";

import { logLines } from "./logLines.ts";

it("opens steps with errors and the last step of a failed check", () => {
  const time = "2026-12-31T21:54:12.0009865Z";
  const log = [
    `${time} ##[group]Setup`,
    "##[notice]Ready",
    "##[endgroup]",
    "##[group]Tests",
    "[command]run",
    "##[warning]Retry",
    "##[error]Broken",
    "##[endgroup]",
    "##[group]Finish",
    "done",
    "##[endgroup]",
    "##[error]Exit 1",
  ].join("\n");
  expect(logLines(log, true)).toMatchObject([
    { time, text: "Setup", open: false, children: [{ kind: "notice", text: "Ready" }] },
    {
      open: true,
      children: [
        { kind: "command", text: "run" },
        { kind: "warning", text: "Retry" },
        { kind: "error", text: "Broken" },
      ],
    },
    { open: true, text: "Finish" },
    { kind: "error", text: "Exit 1" },
  ]);
  expect(logLines(log, false)[2]?.open).toBe(false);
});

it("reads GitLab sections including adjacent marks, options and runner prefixes", () => {
  const log = [
    "\x1b[0Ksection_start:1:get_sources[collapsed=true]\r\x1b[0K\x1b[1mFetching\x1b[m",
    "ok",
    "section_end:2:get_sources\r\x1b[0Ksection_start:3:script\r\x1b[0KTests",
    "2026-12-31T21:54:12Z 00E ERROR: Job failed",
    "section_end:4:script\r\x1b[0K",
    "after",
  ].join("\n");
  expect(logLines(log, false)).toMatchObject([
    { text: "Fetching", open: false, children: [{ text: "ok" }] },
    { text: "Tests", open: true, children: [{ kind: "failure" }] },
    { text: "after" },
  ]);
});

it("keeps SGR across lines and resets it without showing controls", () => {
  expect(
    logLines("\x1b[1;2;3;4;91mred\nnext\x1b[0m plain\x1b[38;5;202morange\x1b[48;2;3;4;5mBG\x1b[0K", false),
  ).toMatchObject([
    {
      text: "red",
      runs: [{ style: { fg: "var(--terminal-bright-red)", bold: true, dim: true, italic: true, underline: true } }],
    },
    {
      text: "next plainorangeBG",
      runs: [
        { style: { fg: "var(--terminal-bright-red)" } },
        { style: {} },
        { style: { fg: "rgb(255 95 0)" } },
        { style: { bg: "rgb(3 4 5)" } },
      ],
    },
  ]);
});

it("settles progress, ignores broken colors and flags only obvious failures", () => {
  expect(logLines("10%\r100%\r\n\x1b[38;5;999mFAIL test\x1b[31\n0 errors\nexpected ERROR: code", false)).toMatchObject([
    { text: "100%" },
    { text: "FAIL test", kind: "failure" },
    { kind: "plain" },
    { kind: "plain" },
  ]);
});

it("shows the command before an Actions failure even if cleanup has its own group", () => {
  const log = "##[group]Build\nmake\n##[endgroup]\nfalse\n##[error]Exit 1\n##[group]Cleanup\nclean\n##[endgroup]";
  expect(logLines(log, true)[0]?.open).toBe(true);
});

it("opens the failed GitLab script whether the excerpt includes artifact collection or not", () => {
  const cleanup =
    "section_end:2:step_script\r\x1b[0Ksection_start:2:upload_artifacts_on_failure[collapsed=true]\r\x1b[0KUploading\nartifact";
  for (const middle of [cleanup, "…"]) {
    const log = `section_start:1:step_script\r\x1b[0K$ make\nit broke\n${middle}\nsection_end:3:upload_artifacts_on_failure\r\x1b[0KERROR: Job failed`;
    const rows = logLines(log, true);
    expect(rows[0]?.open).toBe(true);
    expect(rows[1]?.open).not.toBe(true);
  }
});
