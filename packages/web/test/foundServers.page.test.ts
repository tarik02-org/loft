import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import type { AnswerFoundServers, FoundMcpServer } from "@loft/domain/McpFile";
import { McpServerName } from "@loft/domain/McpServer";
import { FolderId } from "@loft/domain/ProjectFolder";
import { NO_ZONE } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const FOLDER = FolderId.make("folder");
const REF = CredentialRef.make("loft/tides");
const serverOf = (entry: string, more: Partial<FoundMcpServer> = {}): FoundMcpServer => ({
  folderId: FOLDER,
  file: ".mcp.json",
  entry,
  digest: `digest of ${entry}`,
  name: McpServerName.make(entry),
  text: `npx -y ${entry}`,
  isCommand: true,
  wants: [],
  problem: null,
  state: "new",
  ...more,
});
let found: ReadonlyArray<FoundMcpServer> = [
  serverOf("database", {
    text: 'npx -y database --url "${DB_URL}" --level "${LEVEL}"',
    wants: [
      { name: "DB_URL", usual: null, takes: "any" },
      { name: "LEVEL", usual: "info", takes: "any" },
    ],
  }),
  serverOf("docs"),
  serverOf("older", { problem: "It speaks sse, which Loft does not." }),
];
const answers: Array<AnswerFoundServers> = [];

const app = await openApp(["tides"], (loft) => {
  loft.answer("folders.list", () => [
    {
      id: FOLDER,
      environmentId: EnvironmentId.make("host"),
      path: "/srv/harbour",
      isRepository: true,
      remote: null,
      isMain: true,
    },
  ]);
  loft.answer("credentials.list", () => ({
    stores: [OWN_STORE],
    credentials: [{ ref: REF, kind: "secret", description: "", zones: NO_ZONE }],
  }));
  loft.answer("mcp.found", () => found);
  loft.answer("mcp.answerFound", (said) => {
    answers.push(said);
    found = found.map((one) => Object.assign({}, one, { state: "added" }));
  });
});
app.workOn("tides", "host");

const dialog = () => [...document.querySelectorAll("[role=dialog]")].at(-1);
const tick = (name: string) =>
  dialog()?.querySelector<HTMLInputElement>(`input[type=checkbox][aria-label="Add ${name}"]`);

const choice = () =>
  [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=option]")].find((one) =>
    one.textContent.startsWith("tides"),
  );

it("shows each command, and adds what is ticked with what was chosen for it", async () => {
  window.history.pushState(
    null,
    "",
    "/projects/project%20of%20tides?projectSettings=project%20of%20tides&row=part:folders",
  );
  await app.press("2 servers in .mcp.json…");
  await app.until("the servers", () => dialog()?.textContent.includes('--url "${DB_URL}"') === true);
  expect(["database", "docs", "older"].map((name) => [tick(name)?.checked, tick(name)?.disabled])).toEqual([
    [false, false],
    [false, false],
    [false, true],
  ]);
  expect(dialog()?.textContent).toContain("It speaks sse, which Loft does not.");
  expect(dialog()?.textContent).toContain("Skip");
  flushSync(() => {
    tick("database")?.click();
  });
  await app.press("DB_URL from the keychain: As typed");
  await app.until("the credential", () => choice() !== undefined);
  flushSync(() => {
    choice()?.click();
  });
  const level = document.querySelector<HTMLInputElement>("input[placeholder=info]");
  flushSync(() => {
    if (level !== null) {
      typeInto(level, "debug");
    }
  });
  await app.press("Add 1");
  await app.until("the answer", () => answers.length === 1);
  const at = { folderId: FOLDER, file: ".mcp.json" };
  expect(answers[0]).toMatchObject({
    added: [
      {
        ...at,
        entry: "database",
        digest: "digest of database",
        values: { DB_URL: { _tag: "Credential", ref: REF }, LEVEL: { _tag: "Text", text: "debug" } },
      },
    ],
    declined: [{ ...at, entry: "docs", digest: "digest of docs" }],
  });
  await app.until("nothing more to say", () => !document.body.textContent.includes("servers in .mcp.json"));
});
