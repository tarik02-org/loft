import { calls, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { pluginCallOf } from "@loft/client/timeline/pluginCalls";
import { CallId } from "@loft/domain/CallId";
import { PluginId } from "@loft/domain/Plugin";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { MemoryRpcs } from "@loft/plugin-memory/MemoryRpcs";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// Structured timeline views contributed by the coding and memory plugins for their tool calls.

const MEMORY = PluginId.make("memory");
let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  app = await openApp(["pulls", "issues", "memory", "fallbacks"], (server) => {
    server.answer("settings.get", () => ({ view: { line: "above" } }));
    server.answer("plugins.watch", () => [[coding, { ...coding, id: MEMORY, name: "Memory" }]]);
    server.answerFor("coding", CodingRpcs, {
      accounts: () => ({ accounts: [], sites: [] }),
      hosts: () => [],
    });
    server.answerFor("memory", MemoryRpcs, {
      ofThread: () => [],
      list: () => [],
    });
  });
  await app.until(
    "coding and memory plugins to start",
    () => pluginCallOf("pulls__read") !== undefined && pluginCallOf("memory_get") !== undefined,
  );
}, 60_000);

const expandTurn = async () => {
  await app.sees("Worked for");
  flushSync(() => app.buttonsSaying("Worked for").at(-1)?.click());
};

it("renders pulls__read_diff with the diff viewer, pulls__list as compact rows, and pulls__read with Markdown", async () => {
  const diff = [
    "--- packages/web/src/a.ts",
    "+++ packages/web/src/a.ts",
    "@@ -1,2 +1,2 @@",
    "-const a = 1;",
    "+const a = 2;",
    " export { a };",
    "--- assets/icon.png",
    "+++ assets/icon.png",
    "(not shown: not text, or too long)",
    "[There was no room for 1 file. Ask for them in `files`: docs/guide.md]",
  ].join("\n");
  const list = `${JSON.stringify([
    {
      pull: "acme/app#12",
      title: "Fix sidebar folding",
      state: "open",
      by: "hanna",
      head: "fix-fold",
      base: "master",
      updated: "2026-12-31T15:00:00Z",
    },
    {
      pull: "acme/app#11",
      title: "Add timeline views",
      state: "merged",
      by: "tarik",
      head: "views",
      base: "master",
      updated: "2026-12-30T10:00:00Z",
    },
  ])}\n[Only the first 30 are here: narrow it down to find others]`;
  const read = JSON.stringify({
    pull: "acme/app#12",
    url: "https://github.com/acme/app/pull/12",
    title: "Fix sidebar folding",
    state: "open",
    by: "hanna",
    head: "fix-fold",
    base: "master",
    commit: "abc1234",
    merging: "possible",
    review: "approved",
    reviewers: ["tarik"],
    assigned: ["hanna"],
    labels: ["bug"],
    text: "Fixes **sidebar** folding on `360px` screens.",
    checks: [
      { name: "lint", state: "success", check: "1" },
      { name: "types", state: "success", check: "2" },
      { name: "test", state: "failure", check: "3" },
      { name: "deploy-prod", state: "waiting", check: "4" },
      { name: "e2e", state: "cancelled", check: "5" },
      { name: "docs", state: "neutral", check: "6" },
    ],
    conversation: [
      {
        file: "src/a.ts",
        line: 5,
        review: "approved",
        comments: [{ by: "tarik", at: "2026-12-31T15:10:00Z", text: "Ship it with **confidence**." }],
      },
    ],
  });

  app.say("pulls", "idle", [
    user("Inspect PRs"),
    calls("c-diff", "pulls__read_diff", { pull: "acme/app#12" }),
    { _tag: "ToolResult", callId: CallId.make("c-diff"), name: "pulls__read_diff", text: diff, isError: false },
    calls("c-list", "pulls__list", { repository: "acme/app", state: "open" }),
    { _tag: "ToolResult", callId: CallId.make("c-list"), name: "pulls__list", text: list, isError: false },
    calls("c-read", "pulls__read", { pull: "acme/app#12" }),
    { _tag: "ToolResult", callId: CallId.make("c-read"), name: "pulls__read", text: read, isError: false },
  ]);
  await app.open("pulls");
  await expandTurn();
  await app.press("Used pull requests 3 times");

  await app.press("Read the changes of acme/app#12");
  await app.until("the diff viewer", () => document.querySelector("diffs-container") !== null);
  expect(document.body.textContent).toContain("assets/icon.png");
  expect(document.body.textContent).toContain("There was no room for 1 file");

  await app.press("Looked for pull requests in acme/app");
  await app.sees("Fix sidebar folding");
  expect(document.body.textContent).toContain("Add timeline views");
  expect(document.body.textContent).toContain("Merged");
  expect(document.body.textContent).toContain("Only the first 30 are here");
  expect(document.body.textContent).not.toContain('"head":"fix-fold"');

  await app.press("Read acme/app#12");
  await app.sees("Ship it with");
  expect([...document.querySelectorAll("strong")].map((node) => node.textContent)).toContain("sidebar");
  expect([...document.querySelectorAll("strong")].map((node) => node.textContent)).toContain("confidence");
  expect(document.body.textContent).toContain("Approved");
  expect(document.body.textContent).toContain("Awaiting action");
  expect(document.body.textContent).toContain("Cancelled");
  expect(document.body.textContent).toContain("deploy-prod");
  expect(document.body.textContent).toContain("e2e");
  const sidebarProse = [...document.querySelectorAll(".prose")].find((el) => el.textContent.includes("sidebar"));
  expect(sidebarProse?.hasAttribute("data-answer")).toBe(true);
});

it("renders issues__list, issues__search, and issues__read cleanly", async () => {
  const list = JSON.stringify([
    {
      issue: "acme/app#52",
      title: "Polish generic CallDetails",
      by: "tarik",
      labels: ["enhancement"],
      updated: "2026-12-31T14:00:00Z",
    },
  ]);
  const searched = JSON.stringify([
    {
      issue: "PROJ-42",
      title: "Improve dark theme contrast",
      status: "In Progress",
      priority: "High",
      by: "hanna",
      labels: ["ui"],
      updated: "2026-12-31T15:00:00Z",
    },
  ]);
  const read = JSON.stringify({
    issue: "acme/app#52",
    url: "https://github.com/acme/app/issues/52",
    title: "Polish generic CallDetails",
    state: "open",
    by: "tarik",
    assigned: ["tarik"],
    labels: ["enhancement"],
    text: "Render **clean** key/value grids.",
    conversation: [],
  });

  app.say("issues", "idle", [
    user("Inspect issues"),
    calls("i-list", "issues__list", { repository: "acme/app", state: "open" }),
    { _tag: "ToolResult", callId: CallId.make("i-list"), name: "issues__list", text: list, isError: false },
    calls("i-search", "issues__search", { text: "dark theme" }),
    { _tag: "ToolResult", callId: CallId.make("i-search"), name: "issues__search", text: searched, isError: false },
    calls("i-read", "issues__read", { issue: "acme/app#52" }),
    { _tag: "ToolResult", callId: CallId.make("i-read"), name: "issues__read", text: read, isError: false },
  ]);
  await app.open("issues");
  await expandTurn();
  await app.press("Used issues 3 times");

  await app.press("Looked for issues in acme/app");
  await app.sees("Polish generic CallDetails");
  expect(document.body.textContent).toContain("enhancement");
  expect(document.body.textContent).not.toContain('"issue":"acme/app#52"');

  await app.press("Looked for issues: dark theme");
  await app.sees("Improve dark theme contrast");
  expect(document.body.textContent).toContain("In Progress");
  expect(document.body.textContent).toContain("High");

  await app.press("Read acme/app#52");
  await app.until("rendered issue markdown", () =>
    [...document.querySelectorAll("strong")].some((node) => node.textContent === "clean"),
  );
});

it("renders memory_search, memory_get, and memory_save as structured views with Markdown", async () => {
  const search = [
    "- [repository github.com/acme/app] test-db: Use PGlite for unit tests (feedback, id 11111111-1111-4111-8111-111111111111)",
    "1 more: search again with `offset` 1.",
  ].join("\n");
  const get = [
    "## test-db [repository github.com/acme/app]",
    "id: 11111111-1111-4111-8111-111111111111, version: 3, type: feedback, pinned, written by an agent at 2026-12-31T12:00:00.000Z, read 7 times before",
    "> Use PGlite for unit tests",
    "",
    "> Always run **targeted** tests with `pnpm vp test`.",
    "",
    "Origin:",
    "- Confirmed by owner",
  ].join("\n");
  const saved = "Saved: [zone] theme-rule, id 22222222-2222-4222-8222-222222222222, version 1";

  app.say("memory", "idle", [
    user("Check memory"),
    calls("m-search", "memory_search", { query: "test", type: "feedback" }),
    { _tag: "ToolResult", callId: CallId.make("m-search"), name: "memory_search", text: search, isError: false },
    calls("m-get", "memory_get", { names: ["test-db"] }),
    { _tag: "ToolResult", callId: CallId.make("m-get"), name: "memory_get", text: get, isError: false },
    calls("m-save", "memory_save", {
      name: "theme-rule",
      description: "Check light and dark themes",
      type: "feedback",
      scope: "zone",
      body: "Verify **both** themes in Chromium.",
      origin: "Owner request",
    }),
    { _tag: "ToolResult", callId: CallId.make("m-save"), name: "memory_save", text: saved, isError: false },
  ]);
  await app.open("memory");
  await expandTurn();
  await app.press("Used its memory 3 times");

  await app.press("Looked in its memory for: test");
  await app.sees("Use PGlite for unit tests");
  expect(document.body.textContent).not.toContain("11111111-1111-4111-8111-111111111111");
  expect(document.body.textContent).toContain("How to work");

  await app.press("Read the memory test-db");
  await app.until("rendered memory markdown", () =>
    [...document.querySelectorAll("strong")].some((node) => node.textContent === "targeted"),
  );
  expect(document.body.textContent).not.toContain("> Always run");
  expect(document.body.textContent).toContain("Confirmed by owner");
  const memGetProse = [...document.querySelectorAll(".prose")].find((el) => el.textContent.includes("targeted"));
  expect(memGetProse?.hasAttribute("data-answer")).toBe(true);

  await app.press("Remembered theme-rule");
  await app.until("rendered saved memory markdown", () =>
    [...document.querySelectorAll("strong")].some((node) => node.textContent === "both"),
  );
  expect(document.body.textContent).toContain("Saved");
  expect(document.body.textContent).toContain("Owner request");
  const memSaveProse = [...document.querySelectorAll(".prose")].find((el) => el.textContent.includes("both"));
  expect(memSaveProse?.hasAttribute("data-answer")).toBe(false);
});

it("falls back safely to plain text on truncated or unexpected outputs without crashing", async () => {
  const truncatedJson = '{"pull":"acme/app#12","title":"Cut mid-wa';
  const brokenDiff = "--- a.ts\n+++ a.ts\n@@ -1,5 +1,5 @@\n-only one line";
  const unexpectedMemory = "Some unexpected text from an older version";

  app.say("fallbacks", "idle", [
    user("Check fallbacks"),
    calls("f-pr", "pulls__read", { pull: "acme/app#12" }),
    { _tag: "ToolResult", callId: CallId.make("f-pr"), name: "pulls__read", text: truncatedJson, isError: false },
    calls("f-diff", "pulls__read_diff", { pull: "acme/app#12" }),
    { _tag: "ToolResult", callId: CallId.make("f-diff"), name: "pulls__read_diff", text: brokenDiff, isError: false },
    calls("f-mem", "memory_get", { names: ["old"] }),
    { _tag: "ToolResult", callId: CallId.make("f-mem"), name: "memory_get", text: unexpectedMemory, isError: false },
    calls("f-cleaned", "pulls__list", { repository: "acme/app" }),
    {
      _tag: "ToolResult",
      callId: CallId.make("f-cleaned"),
      name: "pulls__list",
      text: "Output cleaned up",
      answer: { start: 0, end: 0 },
      isCleaned: true,
      isError: false,
    },
    calls("f-filtered-diff", "pulls__read_diff", { pull: "acme/app#13", files: ["missing.ts"] }),
    { _tag: "ToolResult", callId: CallId.make("f-filtered-diff"), name: "pulls__read_diff", text: "", isError: false },
    calls("f-pending-diff", "pulls__read_diff", { pull: "acme/app#14" }),
    calls("f-update-by-id", "memory_save", {
      id: "22222222-2222-4222-8222-222222222222",
      version: 1,
      body: "Updated **body**.",
    }),
    {
      _tag: "ToolResult",
      callId: CallId.make("f-update-by-id"),
      name: "memory_save",
      text: "Changed: [zone] renamed-rule, id 22222222-2222-4222-8222-222222222222, version 2",
      isError: false,
    },
    calls("f-unmatched-save", "memory_save", {
      name: "extra-rule",
      body: "Extra body.",
    }),
    {
      _tag: "ToolResult",
      callId: CallId.make("f-unmatched-save"),
      name: "memory_save",
      text: "Waiting for approval from owner",
      isError: false,
    },
  ]);
  await app.open("fallbacks");
  await expandTurn();
  await app.until("the grouped calls", () => app.buttonsSaying("Used ").length > 0);
  for (const button of app.buttonsSaying("Used ")) {
    flushSync(() => {
      button.click();
    });
  }

  await app.press("Read acme/app#12");
  await app.sees(truncatedJson);
  await app.press("Read the changes of acme/app#12");
  await app.sees(brokenDiff);
  await app.press("Read the memory old");
  await app.sees(unexpectedMemory);
  await app.press("Looked for pull requests in acme/app");
  await app.sees("Output cleaned up");
  expect(app.count("Output cleaned up")).toBe(1);

  await app.press("Read the changes of acme/app#13");
  await app.sees("No matching files.");
  expect(document.body.textContent).toContain("missing.ts");

  await app.press("Stopped · reading the changes of acme/app#14");
  expect(document.body.textContent).not.toContain("No file changes.");

  await app.press("Changed the memory");
  await app.sees("renamed-rule");

  await app.press("Remembered extra-rule");
  await app.sees("Waiting for approval from owner");
});
