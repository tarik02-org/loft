import { openApp } from "./app.ts";

import { authQuery, queryClient } from "@loft/client/connection/client";
import { waitUntil } from "@loft/domain/testing/waiting";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import type { UpdateState } from "@loft/domain/UpdateState";
import { updatableId } from "@loft/domain/Updatable";
import type { Updatables } from "@loft/domain/Updatable";
import { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

let state: UpdateState = {
  version: "0.1.0-nightly.20261226.c0ffee1",
  restartableServer: "first",
  canHardRestart: false,
  canUpdate: true,
  newer: "0.1.0-nightly.20261227.1234567",
  isUpdating: false,
  checkedAt: null,
  problem: null,
  build: null,
  isDeveloperMode: false,
};
const [LOFT, TIDES, LINK, SERVER, BOATS] = [
  updatableId("loft", "loft"),
  updatableId("plugins", "tides"),
  updatableId("link", "studio"),
  updatableId("microsandbox", "harbor"),
  updatableId("plugins", "boats"),
];
const PRESS = { _tag: "Press" } as const;
const NOTHING = { at: null, place: null, way: PRESS, doing: null, problem: null } as const;
const FIRST: Updatables = {
  kinds: [
    { id: "loft", title: "Loft", mode: "tell" },
    { id: "plugins", title: "Plugins", mode: "varies" },
  ],
  things: [
    { ...NOTHING, id: LOFT, kind: "loft", name: "Loft", version: "0.1.0", newer: "0.2.0" },
    { ...NOTHING, id: TIDES, kind: "plugins", name: "Tides", version: "1.0.0", newer: null },
  ],
};
let all = FIRST;
/** What there is from now on. */
const become = (next: Partial<Updatables>) => {
  all = { ...FIRST, ...next };
};
const [ofLoft, ofTides] = FIRST.things;
if (ofLoft === undefined || ofTides === undefined) {
  throw new Error("There are two");
}
const app = await openApp(["Tidewatch"], (server) => {
  server.answer("updates.state", () => state);
  server.answer("updates.list", () => all);
  server.answer("updates.check", () => {
    become({ things: [ofLoft, { ...ofTides, newer: "1.1.0" }] });
  });
  server.answer("updates.start", ({ id }) => {
    const going = { _tag: "Going", step: "Downloading", part: 0.4 } as const;
    become({ things: all.things.map((one) => (one.id === id ? { ...one, doing: going } : one)) });
  });
  server.answer("updates.startAll", () => undefined);
  server.answer("updates.say", ({ kind, mode }) => {
    become({ kinds: all.kinds.map((one) => (one.id === kind ? Object.assign({}, one, { mode }) : one)) });
  });
  server.answer("updates.restart", () => undefined);
  server.answer("updates.goBack", () => undefined);
  server.answer("settings.change", () => undefined);
  server.answer("credentials.list", () => ({
    stores: [OWN_STORE],
    credentials: [
      {
        ref: CredentialRef.make("loft/github"),
        kind: "oauth",
        description: "GitHub of Mira",
        zones: NO_ZONE,
        expiresAt: null,
      },
    ],
  }));
});

const inSettings = (selector: string, name: string) =>
  Effect.runPromise(
    Effect.sync(() =>
      [...document.querySelectorAll<HTMLElement>(`:is([role=dialog], [role=listbox]) :is(${selector})`)].find((one) =>
        (one.getAttribute("aria-label") ?? one.textContent).startsWith(name),
      ),
    ).pipe(waitUntil(name, (found): found is HTMLElement => found !== undefined)),
  );
const press = async (selector: string, name: string) => {
  const found = await inSettings(selector, name);
  flushSync(() => {
    found.click();
  });
};

const page = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const isMarked = () => document.querySelector("[data-app-sidebar]")?.textContent.includes("Developer") === true;
const mark = () => document.querySelector("[data-app-sidebar] [role=img][aria-label='Updates are available']");
/** What the row of one says. */
const row = (id: string) =>
  document.querySelector(`[role=dialog] [data-setting="${id}"]`)?.textContent.replaceAll(/\s+/g, " ");
const show = async (next: Partial<Updatables> = {}) => {
  become(next);
  window.history.pushState(null, "", "/?settings=updates");
  await app.until("the list", () => row(LOFT) !== undefined || page().includes("up to date"));
};

it("says beside the settings that there is something newer", async () => {
  await app.until("the mark", () => mark() !== null);
  expect(mark()).not.toBeNull();
});

it("asks before restarting and offers no restart without a launcher", async () => {
  window.history.pushState(null, "", "/?settings=updates");
  await inSettings("button", "Channel");
  expect(row("part:restart")).toContain("Restart server");
  expect(row("part:restart")).not.toContain("Hard restart");
  await press("button", "Restart server");
  await press("button", "Cancel");
  expect(app.server.asked("updates.restart")).toEqual([]);
  await press("button", "Restart server");
  await press("button", "Restart now");
  await app.until("the restart", () => app.server.asked("updates.restart").length > 0);
  expect(app.server.asked("updates.restart")).toEqual([{ server: "first", mode: "soft" }]);
  const before = state;
  state = { ...state, canHardRestart: true, isUpdating: true };
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("both restarts", () => row("part:restart")?.includes("Hard restart") === true);
  expect(document.querySelector('[data-setting="part:restart"] button')?.textContent).toBe("Restart");
  await press("button", "Hard restart");
  await press("button", "Cancel");
  expect(app.server.asked("updates.restart")).toHaveLength(1);
  await press("button", "Hard restart");
  await press("button", "Restart now");
  await app.until("the hard restart", () => app.server.asked("updates.restart").length > 1);
  expect(app.server.asked("updates.restart")[1]).toEqual({ server: "first", mode: "hard" });
  state = { ...before, restartableServer: undefined, canUpdate: false };
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("no launcher", () => page().includes("without its launcher"));
  expect(row("part:restart")).toBeUndefined();
  state = { ...state, isClustered: true };
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("several servers", () => page().includes("Stop all of them, then start the new version on each"));
  state = before;
  app.server.tell("changes.watch", [["updates"]]);
});

it("takes the connection to GitHub for where newer versions are from, and nothing to type", async () => {
  window.history.pushState(null, "", "/?settings=updates");
  await press("button", "Channel");
  await inSettings("label, legend, span", "Nightly");
  expect(document.querySelectorAll("[role=dialog] input[type=password]")).toHaveLength(0);
});

it("goes over to Edge, says what that is, and leaves what becomes of a newer version as it was", async () => {
  window.history.pushState(null, "", "/?settings=updates");
  await press("button", "Channel");
  await press("[role=radio]", "Edge");
  await inSettings("p", "Each change to Loft, minutes after it's merged");
  await press("button", "Save");
  await app.until("the channel", () => app.server.asked("settings.change").length > 0);
  expect(app.server.asked("settings.change").at(-1)).toEqual({ updates: { from: { _tag: "Edge" } } });
});

it("says which build of an agent runs, and goes back from it", async () => {
  const published = "0.1.0-nightly.20261226.c0ffee1";
  const build = {
    isApp: false,
    branch: "lights",
    commit: "c0ffee2",
    threadId: ThreadId.make("gone"),
    what: "Lights",
    published,
    isOverSigned: false,
  };
  state = { ...state, version: `${published}+lights.c0ffee2`, build };
  window.history.pushState(null, "", "/?settings=updates");
  await press("button", "Go back");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("lights · c0ffee2");
  await app.until("the way back", () => app.server.asked("updates.goBack").length > 0);
  state = { ...state, version: published, build: null };
});

it("has the way back also where loft was started without its launcher", async () => {
  const before = state;
  const build = { isApp: true, branch: null, commit: "c0ffee3", threadId: ThreadId.make("gone"), what: "Boats" };
  state = { ...state, canUpdate: false, newer: null, build: { ...build, published: "dev", isOverSigned: false } };
  window.history.pushState(null, "", "/?settings=updates");
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("the app of an agent", () => page().includes("c0ffee3 · only the app"));
  expect(page()).toContain("Go back");
  state = before;
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("what there was before", () => !page().includes("c0ffee3"));
});

it("says of a build that is over a signed version that it is not signed", async () => {
  const before = state;
  const build = { isApp: false, branch: null, commit: "c0ffee4", threadId: ThreadId.make("gone"), what: "Tides" };
  state = { ...state, build: { ...build, published: "0.1.0", isOverSigned: true } };
  window.history.pushState(null, "", "/?settings=updates");
  app.server.tell("changes.watch", [["updates"]]);
  await inSettings("button", "Back to signed version");
  expect(page()).toContain("Not signed");
  state = before;
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("what there was before", () => !page().includes("c0ffee4"));
});

it("shows at the settings that developer mode is on, and asks who it is before it turns it on", async () => {
  window.history.pushState(null, "", "/?settings=updates");
  const toggle = await inSettings("[role=switch]", "Developer mode");
  expect([toggle.getAttribute("aria-checked"), isMarked()]).toEqual(["false", false]);
  await press("[role=switch]", "Developer mode");
  const password = await inSettings("label", "Your Loft password");
  expect(password).toBeDefined();
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await press("button", "Cancel");
  state = { ...state, isDeveloperMode: true };
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("the mark", isMarked);
  state = { ...state, isDeveloperMode: false };
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("no mark", () => !isMarked());
});

it("does not ask for a password that has never been set on this computer", async () => {
  window.history.pushState(null, "", "/?settings=updates");
  const status = queryClient.getQueryData(authQuery.queryKey);
  queryClient.setQueryData(authQuery.queryKey, { ...status, state: "signedIn", passkeys: false, hasNoPassword: true });
  try {
    await press("[role=switch]", "Developer mode");
    await app.until("the way to set a password", () => document.body.textContent.includes("Settings → Sign-in"));
    expect(document.querySelector('[name="loft-password"]')).toBeNull();
    await press("button", "Cancel");
  } finally {
    queryClient.setQueryData(authQuery.queryKey, status);
  }
});

it("has all that is newer in one list, and the rest out of the way", async () => {
  await show();
  expect(row(LOFT)).toContain("0.1.0 0.2.0");
  expect(page()).toContain("1 up to date");
  await press("button", "Check");
  await app.until("what somebody has found", () => row(TIDES)?.includes("1.0.0 1.1.0") === true);
  expect(page()).not.toContain("up to date");
});

it("opens release notes only where available, without running HTML or following unsafe links", async () => {
  const notes = {
    changes: [
      '**New tides** [Guide](https://example.com/guide) [Bad](javascript:alert) <img src=x> <picture><source srcset="https://example.com/pixel.png"><img src="https://example.com/pixel.png" alt="pixel"></picture> <script>alert(1)</script> ![pixel](https://example.com/pixel)',
      "",
      "<details><summary>Full changelog</summary>",
      "",
      "- c0ffee1 allow renaming sandboxes (#228)",
      "",
      "</details>",
    ].join("\n"),
    page: "https://example.com/release",
  };
  await show({ things: [ofLoft, { ...ofTides, newer: "1.1.0", notes }] });
  app.server.tell("changes.watch", [["updates"]]);
  await inSettings("button", "What's new");
  expect(row(LOFT)).not.toContain("What's new");
  expect(row(TIDES)).not.toContain("New tides");
  await press("button", "What's new");
  const item = document.querySelector(`[data-setting="${TIDES}"]`);
  expect(item?.querySelector("strong")?.textContent).toBe("New tides");
  expect(item?.querySelector("img")).toBeNull();
  expect(item?.querySelector("source")).toBeNull();
  expect(item?.querySelector("script")).toBeNull();
  expect(
    Array.from(item?.querySelectorAll('a[target="_blank"][rel~=noreferrer]') ?? [], (link) =>
      link.getAttribute("href"),
    ),
  ).toEqual(["https://example.com/guide", notes.page]);
  expect(item?.querySelector('a[href^="javascript:"]')).toBeNull();
  const details = item?.querySelector("details");
  expect(details).not.toBeNull();
  expect(details?.querySelector("summary")?.textContent).toBe("Full changelog");
  expect(details?.textContent).toContain("c0ffee1 allow renaming sandboxes (#228)");
  expect(item?.textContent).not.toContain("<details>");
  expect(item?.textContent).not.toContain("<summary>");
});

it("says of each what becomes of it, what is in the way, and how a person does it themselves", async () => {
  const link = { ...NOTHING, kind: "link", name: "Loft Link", at: "studio", version: "0.3.0", newer: "0.3.1" };
  await show({
    things: [
      { ...ofLoft, newer: null, problem: "api.github.com can't be reached" },
      { ...ofTides, newer: "1.1.0", doing: { _tag: "Waiting", agents: 2 } },
      { ...link, id: LINK, problem: "It didn't start, so 0.3.0 is back" },
      {
        ...link,
        id: SERVER,
        kind: "microsandbox",
        name: "Loft Microsandbox",
        at: "harbor",
        way: { _tag: "Script", path: "/link/loft-microsandbox/0", pin: null },
      },
      { ...ofTides, id: BOATS, name: "Boats", newer: "2.0.0", isUntested: true },
    ],
  });
  await app.until("the rows", () => row(SERVER) !== undefined);
  expect(row(LOFT)).toContain("0.1.0 · api.github.com can't be reached");
  expect(row(TIDES)).toContain("Waits for 2 agents to finish");
  expect(row(LINK)).toContain("Loft Link on studio");
  expect(row(LINK)).toContain("Couldn't update: It didn't start, so 0.3.0 is back");
  expect(row(SERVER)).toContain("Run this command on harbor");
  expect(row(SERVER)).toContain("/link/loft-microsandbox/0 | sh");
  expect(row(BOATS)).toContain("Loft wasn't tested with this version");
  await press("button", "Update now: Tides");
  await app.until("the press", () => app.server.asked("updates.start").length > 0);
  expect(app.server.asked("updates.start")).toEqual([{ id: TIDES, isNow: true }]);
  await app.until("how far it is", () => row(TIDES)?.includes("Downloading") === true);
  const bar = document.querySelector(`[data-setting="${TIDES}"] [role=progressbar]`);
  expect(bar?.getAttribute("aria-valuenow")).toBe("40");
  // They keep the room, so that nothing moves as the words change.
  const room = document.querySelector(`[data-setting="${TIDES}"] .invisible`);
  expect(room?.textContent.replaceAll(/\s+/g, " ")).toContain("1.0.0 1.1.0");
});

it("updates all at once, unless there is nothing that a person has not to look at first", async () => {
  await show();
  await press("button", "Update all");
  await app.until("the press", () => app.server.asked("updates.startAll").length === 1);
  become({ things: [{ ...ofTides, newer: "2.0.0", isUntested: true }] });
  await app.until("no Loft among them", () => row(LOFT) === undefined);
  expect(await inSettings("button", "Update all")).toHaveProperty("disabled", true);
});

it("keeps updated rows visible with a checkmark after single update and update all", async () => {
  const boats = { ...ofTides, id: BOATS, name: "Boats", version: "2.0.0", newer: "2.1.0" };
  await show({
    things: [ofLoft, { ...ofTides, newer: "1.1.0" }, boats],
  });
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("all three updatable", () => row(TIDES) !== undefined && row(BOATS) !== undefined);

  // Single-item update transitions through Going and stays visible with Updated once done.
  await press("button", "Update: Tides");
  await app.until("tides downloading", () => row(TIDES)?.includes("Downloading") === true);
  become({
    things: [ofLoft, { ...ofTides, version: "1.1.0", newer: null, doing: null }, boats],
  });
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("tides marked updated", () => row(TIDES)?.includes("Updated") === true);
  expect(row(TIDES)).toContain("1.1.0");
  expect(row(TIDES)).toContain("Updated");
  expect(page()).not.toContain("up to date");

  // Update all keeps every remaining updated row visible with Updated too.
  const startsBefore = app.server.asked("updates.startAll").length;
  await press("button", "Update all");
  await app.until("update all sent", () => app.server.asked("updates.startAll").length > startsBefore);
  become({
    things: [
      { ...ofLoft, version: "0.2.0", newer: null, doing: null },
      { ...ofTides, version: "1.1.0", newer: null, doing: null },
      { ...boats, version: "2.1.0", newer: null, doing: null },
    ],
  });
  app.server.tell("changes.watch", [["updates"]]);
  await app.until(
    "all rows marked updated",
    () => row(LOFT)?.includes("Updated") === true && row(BOATS)?.includes("Updated") === true,
  );
  expect(row(TIDES)).toContain("Updated");
  expect(page()).not.toContain("Everything is up to date.");
  expect(await inSettings("button", "Update all")).toHaveProperty("disabled", true);

  // A subsequent newer version clears the Updated state and offers Update again.
  become({
    things: [
      { ...ofLoft, version: "0.2.0", newer: null, doing: null },
      { ...ofTides, version: "1.1.0", newer: "1.2.0", doing: null },
      { ...boats, version: "2.1.0", newer: null, doing: null },
    ],
  });
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("tides offers update again", () => row(TIDES)?.includes("1.1.0 1.2.0") === true);
  expect(row(TIDES)).not.toContain("Updated");
});

it("does not mark Loft as updated after a same-version server restart", async () => {
  await show({
    things: [
      { ...ofLoft, version: "0.2.0", newer: null, doing: { _tag: "Going", step: "Restarting the server", part: null } },
    ],
  });
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("loft restarting", () => row(LOFT)?.includes("Restarting the server") === true);

  become({
    things: [{ ...ofLoft, version: "0.2.0", newer: null, doing: null }],
  });
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("loft back to up to date", () => row(LOFT) === undefined);
  expect(page()).toContain("Everything is up to date.");
  expect(page()).not.toContain("Updated");
});

it("has a choice for each kind of what becomes of newer versions, and tells of none that is off", async () => {
  await show();
  const choice = await inSettings("[role=combobox]", "Plugins");
  expect(choice.textContent).toContain("Varies");
  flushSync(() => {
    choice.click();
  });
  await press("[role=option]", "Install automatically");
  await app.until("the choice", () => app.server.asked("updates.say").length === 1);
  expect(app.server.asked("updates.say")).toEqual([{ kind: "plugins", mode: "itself" }]);
  await app.until("the mark", () => mark() !== null);
  become({ kinds: FIRST.kinds.map((one) => Object.assign({}, one, { mode: "off" as const })) });
  await app.until("no mark", () => mark() === null);
});

it("offers nobody that a kind goes by itself of which only a person updates one", async () => {
  await show({ kinds: [{ id: "harnesses", title: "Harnesses", mode: "tell", isByHand: true }] });
  const choice = await inSettings("[role=combobox]", "Harnesses");
  flushSync(() => {
    choice.click();
  });
  await inSettings("[role=option]", "Notify me");
  const options = [...document.querySelectorAll("[role=option]")].map(({ textContent }) => textContent);
  expect(options).toEqual(["Off", "Notify me"]);
});

it("bypasses the release wait without interrupting agents", async () => {
  await show({ things: [{ ...ofLoft, waitMillis: 172800000 }] });
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("the release age", () => row(LOFT)?.includes("Waiting 2 days") === true);
  await press("button", "Update now: Loft");
  await app.until("the early update", () => app.server.asked("updates.start").some(({ id }) => id === LOFT));
  expect(app.server.asked("updates.start").at(-1)).toEqual({ id: LOFT, isNow: false });
});

it("keeps the Add exception dialog and its item while the new rule is being saved", async () => {
  await show();
  app.server.tell("changes.watch", [["updates"]]);
  await app.until("the items", () => page().includes("1 up to date"));
  await press("button", "Add exception");
  app.server.withhold("settings.change");
  try {
    await press("button", "Save");
    await app.until("the pin shown on the page", () => row("part:age")?.includes("Manual only") === true);
    expect(app.server.asked("settings.change").at(-1)).toEqual({ updates: { exceptions: { [LOFT]: "manual" } } });
    expect(document.querySelector("[role=combobox][aria-label=Item]")?.textContent).toContain("Loft");
    expect(page()).not.toContain("Edit exception");
  } finally {
    app.server.giveNow("settings.change");
  }
});
