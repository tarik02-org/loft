import { openApp } from "./app.ts";
import { preset, setPresets } from "./settingsServer.ts";

import { CallId } from "@loft/domain/CallId";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts"]);
});

it("puts a project aside that is settled, and back once it is reopened", async () => {
  await app.open("charts");
  const inSidebar = (name: string) => app.until(`${name} in the sidebar`, () => app.besides(name) !== undefined);
  await inSidebar("Settle tides");
  app.besides("Settle tides")?.click();
  await app.until("no tides among the open ones", () => app.besides("Settle tides") === undefined);
  // With how many there are.
  await inSidebar("Settled1");
  expect(app.besides("Reopen tides")).toBeUndefined();
  app.besides("Settled1")?.click();
  await inSidebar("Reopen tides");
  app.besides("Reopen tides")?.click();
  await inSidebar("Settle tides");
  expect(app.server.asked("projects.update")).toEqual([
    { projectId: "project of tides", settled: true },
    { projectId: "project of tides", settled: false },
  ]);
  expect(app.besides("Settle charts")).toBeDefined();
});

const buttons = () => [...document.querySelectorAll<HTMLElement>("button[aria-label$='the sidebar']")];
it("has one button that hides it and brings it back, which keeps the focus", async () => {
  await app.open("charts");
  await app.until("the sidebar", () => app.besides("Settle charts") !== undefined);
  const [button, ...others] = buttons();
  expect(others).toEqual([]);
  expect(button?.getAttribute("aria-label")).toBe("Hide the sidebar");
  button?.focus();
  button?.click();
  await app.until("it to be hidden", () => button?.getAttribute("aria-expanded") === "false");
  expect(buttons()).toEqual([button]);
  expect(button?.getAttribute("aria-label")).toBe("Show the sidebar");
  expect(document.activeElement).toBe(button);
  // Twice in a row, before anything has moved.
  button?.click();
  button?.click();
  button?.click();
  await app.until("it to be there", () => button?.getAttribute("aria-expanded") === "true");
  expect(buttons()).toEqual([button]);
  expect(document.activeElement).toBe(button);
});

it("leads who was in the sidebar to its button as a key hides it", async () => {
  await app.open("charts");
  await app.until("the sidebar", () => app.besides("Settle charts") !== undefined);
  app.besides("Settle charts")?.focus();
  app.key("b", { ctrlKey: true });
  await app.until("the button", () => document.activeElement?.getAttribute("aria-label") === "Show the sidebar");
  app.key("b", { ctrlKey: true });
  await app.until("it to be there", () => document.activeElement?.getAttribute("aria-expanded") === "true");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Hide the sidebar");
});

const entry = () =>
  [...document.querySelectorAll("[role=menuitemcheckbox]")].find(({ textContent }) => textContent === "Do not settle");
it("has a check in the menu of a project that is not to settle by itself, and takes it off again", async () => {
  await app.open("charts");
  await app.until("the sidebar", () => app.besides("Settle tides") !== undefined);
  const before = app.server.asked("projects.update").length;
  const row = () => app.besides("Settle tides");
  for (const isChecked of ["false", "true"]) {
    // A menu has what is known as it opens, so it is opened anew until the answer is there.
    await app.until(`the entry with ${isChecked}`, () => {
      if (entry() === undefined) {
        row()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
      } else if (entry()?.getAttribute("aria-checked") !== isChecked) {
        app.key("Escape");
      }
      return entry()?.getAttribute("aria-checked") === isChecked;
    });
    await app.press("Do not settle");
    await app.until("no menu", () => entry() === undefined);
  }
  expect(app.server.asked("projects.update").slice(before)).toEqual([
    { projectId: "project of tides", settlesOnlyByHand: true },
    { projectId: "project of tides", settlesOnlyByHand: false },
  ]);
});

it("offers a temporary mute alongside Mute, and lets the person end it early", async () => {
  await app.open("charts");
  const row = () => app.besides("Settle tides");
  const menu = () =>
    row()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  const updates = () => app.server.asked("threads.update").filter(({ threadId }) => threadId === "tides");
  await app.until("the sidebar", () => row() !== undefined);
  const before = updates().length;

  menu();
  await app.button("Mute");
  await app.press("Mute for an hour");
  await app.until("the mute", () => updates().length > before);
  expect(updates().at(-1)).toEqual({ threadId: "tides", settings: { settings: { isQuiet: true }, lasts: 3_600_000 } });

  app.know("tides", { settings: { settings: { isQuiet: true }, until: Date.now() + 3_600_000 } });
  await app.until("the entry to unmute", () => {
    if (document.querySelector("[role=menu]") === null) {
      menu();
    }
    if ([...document.querySelectorAll("[role=menuitem]")].some((one) => one.textContent.startsWith("Unmute"))) {
      return true;
    }
    app.key("Escape");
    return false;
  });
  await app.touch("Unmute");
  await app.until("the end of the mute", () => updates().length > before + 1);
  expect(updates().at(-1)).toEqual({ threadId: "tides", isQuiet: false });
});

const rowOf = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("nav[aria-label=Projects] a")].find(({ textContent }) =>
    textContent.includes(name),
  );

it("shows a destructive spinner when a thread fails while its subagent is still running", async () => {
  await app.open("charts");
  app.know("tides", { state: "failed", unread: true });
  app.know("tides-helper", {
    projectId: ProjectId.make("project of tides"),
    parent: { threadId: ThreadId.make("tides"), callId: CallId.make("c") },
    state: "running",
  });
  const unseenLabel = "The last turn failed, subagent still working";
  await app.until("red spinner for unseen failure", () =>
    Boolean(rowOf("tides")?.querySelector(`[role=status][aria-label="${unseenLabel}"] .text-destructive`)),
  );
  expect(rowOf("tides")?.querySelector(`[role=status][aria-label="${unseenLabel}"] .text-destructive`)).not.toBeNull();
  // Once seen, the spinner stays destructive instead of turning into a healthy working spinner.
  app.know("tides", { state: "failed", unread: false });
  const seenLabel = "The last turn failed, subagent still working";
  await app.until("red spinner for seen failure", () =>
    Boolean(rowOf("tides")?.querySelector(`[role=status][aria-label="${seenLabel}"] .text-destructive`)),
  );
  expect(rowOf("tides")?.querySelector(`[role=status][aria-label="${seenLabel}"] .text-destructive`)).not.toBeNull();
  // Clean up for any later tests.
  app.know("tides-helper", { state: "idle" });
  app.know("tides", { state: "idle", unread: false });
});

const isGreen = (name: string) =>
  rowOf(name)?.querySelector("[role=img][aria-label=Finished]")?.classList.contains("text-success-foreground");
const isBold = (name: string) => rowOf(name)?.querySelector(".font-medium") !== null;

it("keeps the check of a finished thread once it is read, and no longer in green", async () => {
  await app.open("charts");
  app.know("tides", { state: "idle", result: "done", unread: true });
  await app.until("the green check", () => isGreen("tides") === true);
  expect(isBold("tides")).toBe(true);

  app.know("tides", { unread: false });
  await app.until("the quiet check", () => isGreen("tides") === false);
  expect(isBold("tides")).toBe(false);
});

it("omits mute actions for an enforced choice", async () => {
  await app.open("charts");
  const reads = app.server.asked("presets.list").length;
  setPresets(app.server, [preset({ isQuiet: false })]);
  await app.until("the preset", () => app.server.asked("presets.list").length > reads);
  await app.until("the sidebar", () => app.besides("Settle charts") !== undefined);
  app
    .besides("Settle charts")
    ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  await app.until("thread menu", () => document.querySelector("[role=menuitem]") !== null);
  expect(document.querySelector("[role=menu]")?.textContent).not.toContain("Mute");
  app.key("Escape");
});

it("uses the sidebar for Connections and returns to the project from Overview", async () => {
  await app.open("charts");
  const from = window.location.pathname;
  const original: unknown = window.history.state;
  app.know("tides", { state: "failed", unread: true });
  await app.touch("Connections");
  await app.until("the categories", () => document.querySelector('nav[aria-label="Connection categories"]') !== null);
  expect(document.querySelector('[data-app-sidebar] nav[aria-label="Connection categories"]')).not.toBeNull();
  await app.touch("Overview");
  await app.until("Overview", () => window.location.search.includes("overview"));
  await app.touch("Back to Loft. New activity");
  await app.until("charts", () => window.location.pathname === from);
  expect(window.history.state).toEqual(original);
});
