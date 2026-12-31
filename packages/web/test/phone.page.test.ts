import { PHONE, sizePage, WIDE } from "./page.ts";
import { allHere, oneHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { beforeAll, expect, it } from "vite-plus/test";

// The app at the width of a phone: one screen at a time, each with a way back.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides", "charts", "harbors", "lights"], (server) => {
    // Its tab "Changes" has a button over a thread.
    server.answer("plugins.watch", () => [[coding]]);
  });
});

const at = () => window.location.pathname;
const heads = () => allHere("h1").map(({ textContent }) => textContent);
/** The tab that somebody is in. Those behind it are on the page too. */
const inFront = () => oneHere(".dv-active-group .dv-active-tab")?.textContent;
const sheetSays = (text: string) => document.querySelector("[role=dialog]")?.textContent.includes(text) === true;
/** Whether a card with these words is there. */
const isAskedFor = (words: string) => allHere("main form").some(({ textContent }) => textContent.includes(words));
const isInSettings = () => new URLSearchParams(window.location.search).has("settings");
const isOpen = () => document.querySelector("[role=dialog]") !== null;
const heading = () => oneHere("h1")?.textContent;
/** The address says so first, and the page a moment later. */
const areSettingsThere = () => isInSettings() && document.querySelector("[role=dialog]") !== null;
const comesBack = () =>
  app.until(
    "the threads",
    () => at() === "/threads" && heading() === "Threads" && document.querySelector("[role=dialog]") === null,
  );

it("begins with the threads, and leads back to them from one, as the browser does", async () => {
  await comesBack();
  const before = window.history.length;
  await app.touch("tides");
  await app.comesTo("tides");
  expect(at()).toBe("/threads/tides");
  await app.touch("Back");
  await comesBack();
  // It went back, and made no page of its own that one would have to go through again.
  expect(window.history.length).toBe(before + 1);
  window.history.forward();
  await app.comesTo("tides");
  window.history.back();
  await comesBack();
});

/** As a finger that stays on a row. */
const hold = () => {
  [...document.querySelectorAll("section a")]
    .find(({ textContent }) => textContent.startsWith("charts"))
    ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
};
it("closes a sheet of the first page too, before which there is none", async () => {
  await comesBack();
  hold();
  await app.until("the sheet", isOpen);
  window.history.back();
  await comesBack();
  hold();
  await app.until("the sheet again", isOpen);
  window.history.back();
  await comesBack();
  expect(at()).toBe("/threads");
});

it("goes from a new thread to the threads, and not to where it was begun", async () => {
  await comesBack();
  await app.touch("New");
  await app.until("the start page", () => document.querySelector("[data-start]") !== null);
  expect(at()).toBe("/");
  await app.touch("Back");
  await comesBack();
});

it("closes a sheet as somebody goes back, and stays on the page", async () => {
  await comesBack();
  await app.touch("tides");
  await app.comesTo("tides");
  const openAndGoBack = async () => {
    // Its title opens what there is to know of it.
    document.querySelector<HTMLElement>("header button[aria-haspopup=dialog]")?.click();
    await app.until("the sheet", isOpen);
    window.history.back();
    await app.until("no sheet", () => !isOpen());
    await app.until("the same page", () => at() === "/threads/tides");
  };
  await openAndGoBack();
  await openAndGoBack();
  expect(inFront()).toContain("tides");
  window.history.back();
  await comesBack();
});

it("has beside “Settle” of an open thread that its project is not to settle by itself", async () => {
  await comesBack();
  await app.touch("lights");
  await app.comesTo("lights");
  oneHere("header button[aria-haspopup=dialog]")?.click();
  await app.until("the sheet", () => sheetSays("Settle"));
  await app.press("More");
  expect((await app.button("Do not settle")).getAttribute("aria-checked")).toBe("false");
  await app.press("Do not settle");
  await app.until("it to be told", () => app.server.asked("projects.update").length > 0);
  expect(app.server.asked("projects.update")).toEqual([{ projectId: "project of lights", settlesOnlyByHand: true }]);
  window.history.back();
  await app.until("no sheet", () => !isOpen());
  window.history.back();
  await comesBack();
});

it("has projects and environments in the settings, and goes back step by step", async () => {
  await comesBack();
  await app.touch("Settings");
  await app.until("the settings", areSettingsThere);
  await app.touch("Environments");
  await app.until("the environments", () => at() === "/environments" && !isInSettings());
  await app.until("no settings", () => document.querySelector("[role=dialog]") === null);
  await app.touch("Back");
  await app.until("the settings again", () => at() === "/threads" && areSettingsThere());
  await app.touch("Threads");
  await app.until("the threads alone", () => !isInSettings());
  await comesBack();
  // Two steps back from the environments, and nothing else on the way.
  window.history.go(2);
  await app.until("the environments again", () => at() === "/environments");
  await app.until("no settings", () => document.querySelector("[role=dialog]") === null);
  await app.touch("Back");
  await app.until("the settings once more", areSettingsThere);
  await app.touch("Threads");
  await comesBack();
  expect(isInSettings()).toBe(false);
});

it("has an agent that waits before all others, with what it asks", async () => {
  await comesBack();
  app.ask("harbors", "call", {
    _tag: "Questions",
    questions: [{ name: "Berth", question: "Which berth is free?", choices: [], several: false }],
    isAwaited: true,
  });
  await app.until("the question", () => document.body.textContent.includes("Which berth is free?"));
  const rows = [...document.querySelectorAll("section")].map((section) => section.textContent);
  expect(rows[0]).toMatch(/^Needs you.*harbors.*Which berth is free\?/);
  // Not a second time below.
  expect(rows.slice(1).join("\n")).not.toContain("harbors");
  // Another thread says it at its way back.
  await app.touch("tides");
  await app.comesTo("tides");
  await app.touch("Back. An agent needs you");
  await comesBack();
  await app.touch("harbors");
  await app.comesTo("harbors");
  await app.sees("Which berth is free?");
  await app.touch("Back");
  await comesBack();
});

it("asks at the end of the conversation, once, above the message field", async () => {
  await comesBack();
  app.ask("lights", "call", {
    _tag: "Approval",
    action: { kind: "command.run", target: "lighthouse", detail: "systemctl restart lamp" },
  });
  await app.touch("lights");
  await app.comesTo("lights");
  await app.sees("systemctl restart lamp");
  expect(app.count("systemctl restart lamp")).toBe(1);
  await app.press("Decline…");
  await app.fill("What to do instead", "Ask the keeper");
  await app.press("Decline");
  // Its words are away while one declines, and it has a way back of its own then. So it is known by its title.
  await app.until("no card", () => !isAskedFor("Allow the agent to"));
  expect(app.server.asked("requests.answer").at(-1)?.answer).toEqual({ _tag: "Declined", note: "Ask the keeper" });
  await app.touch("Back");
  await comesBack();
});

it("only chooses with a tap what is asked, and sends that with the button", async () => {
  await comesBack();
  const answers = () => app.server.asked("requests.answer");
  const before = answers().length;
  app.ask("charts", "call", {
    _tag: "Questions",
    questions: [
      {
        name: "Boat",
        question: "Does the last boat wait?",
        choices: [{ label: "It waits" }, { label: "It leaves" }],
        several: false,
      },
    ],
    isAwaited: true,
  });
  await app.touch("charts");
  await app.comesTo("charts");
  await app.sees("Does the last boat wait?");
  await app.touch("It waits");
  await app.touch("It leaves");
  expect(answers()).toHaveLength(before);
  // The message field has a button of that name too.
  const send = [...document.querySelectorAll<HTMLElement>("form button")].find(
    (button) => button.textContent === "Send" && button.closest("form")?.textContent.includes("the last boat") === true,
  );
  expect(send).toBeDefined();
  send?.click();
  await app.until("no card", () => !isAskedFor("the last boat"));
  expect(answers().at(-1)?.answer).toEqual({ _tag: "Said", said: [{ chosen: ["It leaves"] }] });
  await app.touch("Back");
  await comesBack();
});

it("asks several things one after the other, and goes back to one that was answered", async () => {
  await comesBack();
  const choices = [{ label: "Yes" }, { label: "No" }];
  app.ask("lights", "several", {
    _tag: "Questions",
    questions: ["Is the quay open?", "Is the crane free?", "Is there ice?"].map((question) => ({
      name: question.slice(-5),
      question,
      choices,
      several: false,
    })),
    isAwaited: true,
  });
  await app.touch("lights");
  await app.comesTo("lights");
  await app.sees("1 of 3");
  expect(app.count("Is the crane free?")).toBe(0);
  await app.touch("Yes");
  await app.touch("Next");
  await app.sees("2 of 3");
  await app.sees("Is the crane free?");
  // The page has a button of that name too.
  [...document.querySelectorAll<HTMLElement>("form button")].find(({ textContent }) => textContent === "Back")?.click();
  await app.sees("1 of 3");
  await app.sees("Is the quay open?");
  await app.touch("Back");
  await comesBack();
});

it("goes to any of many questions by the count of them", async () => {
  await comesBack();
  app.ask("lights", "many", {
    _tag: "Questions",
    questions: Array.from({ length: 20 }, (_, index) => ({
      name: `Berth ${index + 1}`,
      question: `Is berth ${index + 1} free?`,
      choices: [],
      several: false,
    })),
    isAwaited: true,
  });
  await app.touch("lights");
  await app.comesTo("lights");
  await app.touch("1 of 20");
  await app.touch("Berth 17");
  await app.sees("17 of 20");
  expect(app.count("Is berth 17 free?")).toBe(1);
  // At the first one the card has no "Back" of its own.
  await app.touch("17 of 20");
  await app.touch("Berth 1");
  await app.sees("1 of 20");
  await app.touch("Back");
  await comesBack();
});

it("shows one tab at a time, and goes back to the conversation first", async () => {
  await comesBack();
  await app.touch("tides");
  await app.comesTo("tides");
  await app.touch("Files");
  await app.until("the files", () => heads().includes("Files") && at() !== "/threads/tides");
  expect(at()).toBe("/projects/project%20of%20tides");
  await app.touch("Back");
  await app.comesTo("tides");
  // The address follows the tab.
  await app.until("the address of the thread", () => at() === "/threads/tides");
  await app.touch("Back");
  await comesBack();
});

it("goes back through what was opened as the browser does, and past what was closed", async () => {
  /** The address says so first, the tabs a moment later, and then their heads. */
  const comesToFront = (title: string) => {
    const isThread = title === "tides";
    return app.until(
      `${title} in front`,
      () =>
        inFront()?.includes(title) === true &&
        (at() === "/threads/tides") === isThread &&
        // The one over the thread stays there behind the tabs.
        allHere("[aria-label^='What is open']").length === (isThread ? 1 : 2),
    );
  };
  await comesBack();
  await app.touch("tides");
  await comesToFront("tides");
  await app.touch("Changes");
  await comesToFront("Changes");
  await app.touch("Back");
  await comesToFront("tides");
  await app.touch("Files");
  await comesToFront("Files");
  await app.touch("What is open");
  await app.touch("Changes");
  await comesToFront("Changes");
  window.history.back();
  await comesToFront("Files");
  window.history.forward();
  await comesToFront("Changes");
  await app.until("no sheet", () => document.querySelector("[role=dialog]") === null);
  await app.touch("What is open");
  await app.touch("Close Files");
  await app.until("one of them", () => oneHere("[aria-label='Close Files']") === null);
  expect(inFront()).toContain("Changes");
  await app.touch("Changes");
  await app.until("no sheet", () => document.querySelector("[role=dialog]") === null);
  window.history.back();
  await comesToFront("tides");
  await app.touch("Back");
  await comesBack();
});

it("stays with its thread, and what is written there, as the window gets wide and narrow again", async () => {
  await comesBack();
  await app.touch("charts");
  await app.comesTo("charts");
  await app.write("Half a thought");
  sizePage(WIDE);
  await app.until("the sidebar", () => app.besides("Settle charts") !== undefined);
  await app.comesTo("charts");
  expect(app.written()).toContain("Half a thought");
  expect(at()).toBe("/threads/charts");
  sizePage(PHONE);
  await app.until("no sidebar", () => document.querySelector("nav[aria-label=Projects]") === null);
  await app.comesTo("charts");
  expect(app.written()).toContain("Half a thought");
  await app.touch("Back");
  await comesBack();
});

it("opens beside a thread all that can be opened, from one list with what is open", async () => {
  await comesBack();
  await app.touch("lights");
  await app.comesTo("lights");
  await app.touch("What is open");
  await app.until("the sheet", isOpen);
  await app.touch("Files");
  await app.until("the page of files", () => document.querySelector("[aria-label='Back from Files']") !== null);
  window.history.back();
  await app.until("the list again", () => document.querySelector("[aria-label='Back from Files']") === null);
  expect(isOpen()).toBe(true);
  await app.fill("Search what to open", "chan");
  await app.until("what is found", () => !sheetSays("Files") && sheetSays("Changes"));
  await app.touch("Changes");
  await app.until("the changes", () => inFront()?.includes("Changes") === true && !isOpen());
  window.history.back();
  await app.until("the thread", () => inFront()?.includes("lights") === true);
  await app.touch("What is open, 1");
  await app.touch("Close Changes");
  await app.until("nothing open", () => oneHere("[aria-label='Close Changes']") === null);
  window.history.back();
  await app.until("no sheet", () => !isOpen());
  await app.touch("Back");
  await comesBack();
});
