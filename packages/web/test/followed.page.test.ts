import { agent, allHere, calls, openApp, user, wordsOf } from "./app.ts";

import type { ThreadNews } from "@loft/domain/LivePiece";
import { USUAL } from "@loft/domain/Theme";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import { sight } from "@loft/client/connection/sight";
import { wantedInThread } from "@loft/client/thread/wanted";
import { itemAt, says, turnOf, userAt } from "@loft/client/testing/turns";
import { beforeAll, expect, it, vi } from "vite-plus/test";

// Who follows a thread hears all of it once, whatever becomes of the connection, and only for as long as it is shown or
// was a moment ago.

const MANY = Array.from({ length: 20 }, (_, index) => `buoy ${index + 1}`);
const NAMES = [
  "long",
  "broken",
  "ended",
  "missed",
  "unseen",
  "over",
  "asked",
  "away",
  "versions",
  "tides",
  "harbour",
  ...MANY,
];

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

/** As once nobody could see the page for a minute. */
const rest = async (name: string) => {
  sight.setState({ isResting: true });
  await app.until("nobody to follow it", () => followers(name) === 0);
};
const comeBack = () => {
  sight.setState({ isResting: false });
};

/** The first words of an answer are there, and then `breaks` comes in between. Tells what there is after that. */
const goesOnAfter = async (name: string, breaks: () => void | Promise<void>) => {
  app.say(name, "running", [user("When is high water?")]);
  await app.open(name);
  await app.until("the page to follow it", () => followers(name) === 1);
  speaks(name, "The tide ");
  speaks(name, { had: 9, keep: 9, more: "turns " });
  await seesAtTheEnd("The tide turns");
  const before = askedFor(name).length;
  await breaks();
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

it("has each word once where nobody saw the page for a while", async () => {
  const now = await goesOnAfter("unseen", async () => {
    await rest("unseen");
    speaks("unseen", "Nobody is told this");
    expect(shown()).toContain("The tide turns");
    comeBack();
  });
  expect(now).toEqual(ONCE);
});

it("has each word once where the connection was lost too while nobody saw the page", async () => {
  const now = await goesOnAfter("away", async () => {
    await rest("away");
    const before = app.server.asked("changes.watch").length;
    app.server.lose();
    await app.until("the page to be connected again", () => app.server.asked("changes.watch").length > before);
    expect(followers("away")).toBe(0);
    comeBack();
  });
  expect(now).toEqual(ONCE);
});

it("does not look at work while nobody hears of it, and shows how it ended once somebody comes back", async () => {
  app.say("over", "running", [user("When is high water?")]);
  await app.open("over");
  await app.until("the page to follow it", () => followers("over") === 1);
  await app.button("Stop");
  const before = askedFor("over").length;
  await rest("over");
  await app.until("nothing to stop", () => !allHere("main button").some((one) => wordsOf(one) === "Stop"));
  app.say("over", "idle", [agent("At noon."), user("And low water?"), agent("At six.")]);
  comeBack();
  await seesAtTheEnd("At six.");
  expect([app.count("At noon."), app.count("When is high water?")]).toEqual([1, 1]);
  // Once, from the question on.
  expect(
    askedFor("over")
      .slice(before)
      .map(({ after }) => after?.position),
  ).toEqual([1]);
});

it("has a question that came while nobody saw the page, and takes its answer", async () => {
  app.say("asked", "running", [user("Which pier?")]);
  await app.open("asked");
  await app.until("the page to follow it", () => followers("asked") === 1);
  await rest("asked");
  app.say("asked", "running", [calls("call", "ask", {})]);
  app.ask("asked", "call", {
    _tag: "Approval",
    action: { kind: "equipment.take", target: "harbor", detail: "" },
    asked: {
      by: [{ kind: "basics", name: "Basics" }],
      lines: [{ _tag: "Tools", category: "dangerous" }],
      steps: [[{ _tag: "Tool", tool: "harbor/publish" }]],
    },
  });
  await app.until("its card", () => allHere("main form").length === 1);
  app.leaveField();
  await app.until("the key", () => app.key("1"));
  // Nobody could read yet what it is about.
  app.key("Enter");
  expect(app.server.asked("requests.answer")).toEqual([]);
  comeBack();
  await app.until("the answer", () => {
    app.key("Enter");
    return app.server.asked("requests.answer").length === 1;
  });
});

it("does not stop an agent for another version because nobody saw the page", async () => {
  app.say("versions", "running", [user("When is high water?")]);
  await app.open("versions");
  await app.until("the page to follow it", () => followers("versions") === 1);
  wantedInThread.want(ThreadId.make("versions"), {
    place: { _tag: "Text", position: 1 },
    words: [],
    branchId: BranchId.make("other"),
  });
  await app.button("Stop and show");
  await rest("versions");
  await app.until("the question to be gone", () => !app.asksSomething());
  comeBack();
  await app.button("Stop and show");
  expect(app.server.asked("threads.choose")).toEqual([]);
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

it("draws and copies the stored end of a long answer after reconnecting", async () => {
  const name = "long";
  const prefix = "x".repeat(4100);
  const answer = `${prefix} tide 2`;
  app.say(name, "running", [user("Which tide?")]);
  await app.open(name);
  await app.until("the page to follow it", () => followers(name) === 1);
  speaks(name, `${prefix} tide 1`);
  await seesAtTheEnd("tide 1");

  const turn = (position: number, question: string) =>
    turnOf(
      [
        userAt(position, question),
        {
          ...itemAt(position + 1, says(prefix.slice(0, 1000))),
          parts: [{ path: "/text", mediaType: "text/plain", size: answer.length, count: null }],
        },
      ],
      { ordinal: position === 1 ? 1 : 2 },
    );
  app.server.answer("threads.events", () => [
    {
      _tag: "Turns",
      branchId: BranchId.make(`${name} 1`),
      after: 0,
      turns: [turn(1, "Which tide?"), turn(3, "And then?")],
    },
    { _tag: "State", state: "idle", waiting: [] },
    { _tag: "Live", live: { partial: null, tools: [] } },
  ]);
  app.server.answer("threads.content", ({ position }) => ({
    mediaType: "text/plain",
    text: position === 2 ? `${prefix} tide 1` : answer,
  }));
  app.server.withhold("threads.content");
  app.server.lose();
  await seesAtTheEnd("And then?");
  expect(shown().includes("tide 1")).toBe(false);

  class Copy {
    readonly blob: Promise<Blob>;
    constructor(data: { readonly "text/plain": Promise<Blob> }) {
      this.blob = data["text/plain"];
    }
  }

  vi.stubGlobal("ClipboardItem", Copy);
  const copied: Array<string> = [];
  const write = async ([item]: ReadonlyArray<Copy>) => {
    const blob = await item?.blob;
    if (blob !== undefined) {
      copied.push(await blob.text());
    }
  };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });

  await app.press("Copy message");
  app.server.giveNow("threads.content");
  await seesAtTheEnd("tide 2");
  await app.until("the answer on the clipboard", () => copied.length > 0);
  expect(copied).toEqual([answer]);
});
