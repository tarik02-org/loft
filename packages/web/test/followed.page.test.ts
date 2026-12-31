import { agent, allHere, openApp, user } from "./app.ts";

import type { ThreadNews } from "@loft/domain/LivePiece";
import { USUAL } from "@loft/domain/Theme";
import type { ThreadId } from "@loft/domain/Thread";
import { says } from "@loft/client/testing/turns";
import { beforeAll, expect, it } from "vite-plus/test";

// Who follows a thread hears all of it once, whatever becomes of the connection, and only for as long as it is shown or
// was a moment ago.

const MANY = Array.from({ length: 20 }, (_, index) => `buoy ${index + 1}`);
const NAMES = ["broken", "ended", "missed", "tides", "harbour", ...MANY];

type App = Awaited<ReturnType<typeof openApp>>;
let app: App;
beforeAll(async () => {
  app = await openApp(NAMES, (server) => {
    // Else words come at the pace of the browser's frames, which a made page counts by another clock.
    server.answer("themes.appearance", () => ({ revision: 1, themes: [], chosen: { ...USUAL, motion: "off" } }));
  });
  for (const name of ["tides", "harbour", ...MANY]) {
    app.say(name, "idle", [user("What do we know?"), agent(`All about ${name}.`)]);
  }
}, 60_000);

const of =
  (name: string) =>
  ({ threadId }: { readonly threadId: ThreadId }) =>
    threadId === name;
type Live = Extract<ThreadNews, { readonly _tag: "Live" }>["live"];
/** The agent has said so much by now: all of it, or what is new in it, as a server tells it. */
const speaks = (name: string, text: NonNullable<Live["partial"]>["text"]) => {
  const live: Live = { partial: { ...says(""), text, toolCalls: [] }, tools: [] };
  app.server.tell("threads.events", [{ _tag: "Live", live }], of(name));
};
const askedFor = (name: string) => app.server.asked("threads.events", of(name));
const followers = (name: string) => app.server.followers("threads.events", of(name));
const goTo = (name: string) => {
  window.history.pushState(null, "", `/threads/${encodeURIComponent(name)}`);
};
/** What a person can read of the conversations now. */
const shown = () =>
  allHere("main [data-anchor]")
    .map(({ textContent }) => textContent)
    .join(" ");

/** Without a layout nothing tells the page that a row came, and it draws what is in sight once it is looked at. */
const seesAtTheEnd = (text: string) =>
  app.until(`“${text}” at the end`, () => {
    app.scrollTo(1);
    return shown().includes(text);
  });

/** The first words of an answer are there, and then `breaks` comes in between. Tells what there is after that. */
const goesOnAfter = async (name: string, breaks: () => void) => {
  app.say(name, "running", [user("When is high water?")]);
  await app.open(name);
  await app.until("the page to follow it", () => followers(name) === 1);
  speaks(name, "The tide ");
  speaks(name, { had: 9, keep: 9, more: "turns " });
  await seesAtTheEnd("The tide turns");
  const before = askedFor(name).length;
  breaks();
  await app.until("it to be asked for again", () => askedFor(name).length > before && followers(name) === 1);
  const from = askedFor(name).at(-1)?.after?.position;
  speaks(name, "The tide turns at noon, ");
  speaks(name, { had: 24, keep: 24, more: "or so" });
  await seesAtTheEnd("The tide turns at noon, or so");
  const [answers, questions] = [app.count("The tide"), app.count("When is high water?")];
  app.say(name, "idle", [agent("The tide turns at noon, or so.")]);
  await seesAtTheEnd("or so.");
  return { from, answers, questions, answersInTheEnd: app.count("The tide") };
};
/** It is asked for from the question on, which is there already, and not from the beginning. */
const ONCE = { from: 1, answers: 1, questions: 1, answersInTheEnd: 1 };

it("has each word of an answer once where the connection breaks in the middle of it", async () => {
  const now = await goesOnAfter("broken", () => {
    app.server.lose();
  });
  expect(now).toEqual(ONCE);
});

it("has each word once where the server ends what it tells, and the connection stays", async () => {
  const now = await goesOnAfter("ended", () => {
    app.server.end("threads.events", of("ended"));
  });
  expect(now).toEqual(ONCE);
});

it("has each word once where a piece of it did not come", async () => {
  const now = await goesOnAfter("missed", () => {
    speaks("missed", { had: 99, keep: 99, more: "lost" });
  });
  expect(now).toEqual(ONCE);
});

it("follows the thread that is shown and the one just left, each once, also after many steps to and fro", async () => {
  for (const name of ["tides", "harbour", "tides", "harbour", "tides", "harbour", "tides"]) {
    goTo(name);
  }
  await app.until("what is said there", () => shown().includes("All about tides."));
  // Nobody was in the other for long enough to have it drawn.
  await app.until("one who follows it", () => followers("tides") === 1);
  expect(followers("harbour")).toBe(0);
  goTo("harbour");
  await app.until("what is said there", () => shown().includes("All about harbour."));
  expect(shown()).not.toContain("All about tides.");
  await app.until("one who follows each", () => followers("tides") === 1 && followers("harbour") === 1);
});

it("follows no more than the last few of those that were opened and left", async () => {
  for (const name of MANY) {
    goTo(name);
    await app.until(`what is said in ${name}`, () => shown().includes(`All about ${name}.`));
  }
  await app.until("those who follow one", () => app.server.followers("threads.events") === 4);
  expect(MANY.slice(-4).map(followers)).toEqual([1, 1, 1, 1]);
  window.history.pushState(null, "", "/");
  await app.until("one less, as none is shown", () => app.server.followers("threads.events") === 3);
  expect(MANY.slice(-3).map(followers)).toEqual([1, 1, 1]);
}, 60_000);
