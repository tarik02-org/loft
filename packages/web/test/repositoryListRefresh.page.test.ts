import { allHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { offerOf } from "@loft/client/commands/offers";
import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, ForgeKind } from "@loft/plugin-coding/contract/Forge";
import type { IssueItem, ItemList, ItemRef, PullItem, ShownForge } from "@loft/plugin-coding/contract/Forge";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// Manual refresh button in the repository pull requests / issues list toolbar.

const HOST = "https://forge.example";
const ann = {
  id: AccountId.make("ann"),
  kind: ForgeKind.make("fake"),
  address: HOST,
  credential: CredentialRef.make("loft/ann"),
  name: "ann",
  person: { login: "ann", name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
};
const itemOf = (kind: ItemRef["kind"], number: number, title: string, state: "open" | "closed" = "open") => ({
  ref: { accountId: ann.id, repository: "acme/app", kind, number },
  url: `${HOST}/acme/app/${kind}/${number}`,
  title,
  author: ann.person,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state,
});
const pullOf = (number: number, title: string, state: "open" | "closed" = "open"): PullItem => ({
  ...itemOf("pull", number, title, state),
  head: "work",
  base: "main",
});
const issueOf = (number: number, title: string, state: "open" | "closed" = "open"): IssueItem =>
  itemOf("issue", number, title, state);

const forge: ShownForge = {
  kind: ann.kind,
  name: "Fake",
  logo: "",
  address: HOST,
  pull: { name: "pull request", short: "PR", sign: "#" },
  pages: [],
  service: ServiceId.make("fake"),
  can: ["code", "issues"],
  issuesIn: "repository",
};

let openPulls: ReadonlyArray<PullItem> = [pullOf(12, "Fix login")];
let closedPulls: ReadonlyArray<PullItem> = [pullOf(5, "Old cleanup", "closed")];
let openIssues: ReadonlyArray<IssueItem> = [issueOf(7, "High tide")];
const askedPulls: Array<{ readonly repository: string; readonly state: ItemList }> = [];
const askedIssues: Array<{ readonly repository: string; readonly state: ItemList }> = [];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [[forge]],
      accounts: () => ({ accounts: [ann], sites: [] }),
      links: () => [],
      opened: () => undefined,
      spoken: () => [],
      speakers: () => [],
      checkouts: () => [],
      repositories: () => [
        { address: HOST, repository: "acme/app", accountId: ann.id, accounts: [], problem: null },
        { address: HOST, repository: "acme/private", accountId: null, accounts: [], problem: "No account sees it" },
      ],
      trackers: () => [],
      pulls: ({ repository, state }) => {
        askedPulls.push({ repository, state });
        return state === "open" ? openPulls : closedPulls;
      },
      issues: ({ repository, state }) => {
        askedIssues.push({ repository, state });
        return openIssues;
      },
    });
  });
  await app.open("tides");
  await app.until("the command", () => offerOf("coding/list", false) !== undefined);
  offerOf("coding/list", false)?.run();
  await app.until("the first pull request", () => hasRow("Fix login"));
});

const hasRow = (title: string) =>
  allHere("main li[data-anchor] > button").some((row) => row.textContent.includes(title));
const refreshButton = () =>
  allHere('main button[aria-label="Refresh"]').find(
    (one): one is HTMLButtonElement => one instanceof HTMLButtonElement,
  );
const hasSpinner = (button: HTMLButtonElement | undefined) => button?.querySelector('[role="status"]') !== null;
const heard = (tag: string) => app.server.heard().filter((one) => one.tag === tag);
const clickToggle = (label: string) => {
  flushSync(() => {
    allHere("main button, main [role=radio]")
      .find(({ textContent }) => textContent === label)
      ?.click();
  });
};

it("refetches the pull requests list immediately, shows a spinner without dropping focus, and ignores duplicate clicks in flight", async () => {
  const button = refreshButton();
  expect(button).toBeDefined();
  expect(button?.getAttribute("data-tip")).toBe("Refresh");
  expect(button?.getAttribute("aria-busy")).toBe("false");
  expect(button?.disabled).toBe(false);
  expect(hasSpinner(button)).toBe(false);

  const heardPullsBefore = heard("coding/pulls").length;
  const heardIssuesBefore = heard("coding/issues").length;
  openPulls = [pullOf(12, "Fix login"), pullOf(45, "Add refresh")];
  app.server.withhold("coding/pulls");
  try {
    button?.focus();
    expect(document.activeElement).toBe(button);
    flushSync(() => {
      button?.click();
    });
    await app.until("spinner while refetching", () => hasSpinner(refreshButton()));
    await app.until("the pull requests refetch request", () => heard("coding/pulls").length === heardPullsBefore + 1);
    expect(refreshButton()?.getAttribute("aria-busy")).toBe("true");
    expect(refreshButton()?.disabled).toBe(false);
    expect(document.activeElement).toBe(refreshButton());
    expect(heard("coding/pulls").at(-1)?.payload).toMatchObject({ repository: "acme/app", state: "open" });
    expect(heard("coding/issues")).toHaveLength(heardIssuesBefore);

    // Clicking again while already fetching does not fire a duplicate request.
    flushSync(() => {
      refreshButton()?.click();
    });
    expect(heard("coding/pulls")).toHaveLength(heardPullsBefore + 1);
  } finally {
    app.server.giveNow("coding/pulls");
  }
  await app.until("the refreshed pull request", () => hasRow("Add refresh"));
  await app.until("the spinner clears", () => refreshButton() !== undefined && !hasSpinner(refreshButton()));
  expect(refreshButton()?.getAttribute("aria-busy")).toBe("false");
  expect(refreshButton()?.disabled).toBe(false);
  expect(document.activeElement).toBe(refreshButton());
});

it("refetches the currently selected state and issues list", async () => {
  clickToggle("Closed");
  await app.until("the closed pull request", () => hasRow("Old cleanup"));

  const closedCallsBefore = askedPulls.length;
  closedPulls = [pullOf(5, "Old cleanup", "closed"), pullOf(6, "Merged fix", "closed")];
  flushSync(() => {
    refreshButton()?.click();
  });
  await app.until("the refreshed closed pull request", () => hasRow("Merged fix"));
  expect(askedPulls).toHaveLength(closedCallsBefore + 1);
  expect(askedPulls.at(-1)).toEqual({ repository: "acme/app", state: "closed" });

  clickToggle("Open");
  clickToggle("Issues");
  await app.until("the open issue", () => hasRow("High tide"));

  const pullsBeforeIssuesRefresh = askedPulls.length;
  const heardIssuesBefore = heard("coding/issues").length;
  openIssues = [issueOf(7, "High tide"), issueOf(8, "Low battery")];
  app.server.withhold("coding/issues");
  try {
    flushSync(() => {
      refreshButton()?.click();
    });
    await app.until("spinner while refetching issues", () => hasSpinner(refreshButton()));
    expect(refreshButton()?.getAttribute("aria-busy")).toBe("true");
    await app.until("the issues refetch request", () => heard("coding/issues").length === heardIssuesBefore + 1);
    expect(askedPulls).toHaveLength(pullsBeforeIssuesRefresh);
  } finally {
    app.server.giveNow("coding/issues");
  }
  await app.until("the refreshed issue", () => hasRow("Low battery"));
  await app.until("the issues spinner clears", () => refreshButton() !== undefined && !hasSpinner(refreshButton()));
  expect(refreshButton()?.getAttribute("aria-busy")).toBe("false");
  expect(askedIssues.at(-1)).toEqual({ repository: "acme/app", state: "open" });
});

it("disables refresh when the repository has no accessible account", async () => {
  const picker = allHere('main button[aria-label="Repository"]')[0];
  expect(picker).toBeDefined();
  flushSync(() => {
    picker?.click();
  });
  await app.until("the private repository option", () =>
    allHere("[role=option]").some((option) => option.textContent.includes("acme/private")),
  );
  flushSync(() => {
    allHere("[role=option]")
      .find((option) => option.textContent.includes("acme/private"))
      ?.click();
  });
  await app.until(
    "the repository problem",
    () => document.querySelector("main")?.textContent.includes("No account sees it") === true,
  );
  expect(refreshButton()?.disabled).toBe(true);
});
