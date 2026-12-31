import { openApp, user } from "./app.ts";

import { offerOf } from "@loft/client/commands/offers";
import type { Found } from "@loft/domain/Search";
import { ThreadId } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";
import { flushSync } from "react-dom";

// One field for threads, what was said in them, what can be done and the settings.

let app: Awaited<ReturnType<typeof openApp>>;
const field = () => document.querySelector<HTMLInputElement>("[role=dialog] input[role=combobox]");
/** What is listed, with the headings. */
const listed = () =>
  Array.from(
    document.querySelectorAll("[role=dialog] [role=listbox] :is([role=option], p[role=presentation])"),
    (one) => (one.matches("p") ? `# ${one.textContent}` : (one.querySelector("span.truncate")?.textContent ?? "said")),
  );
const open = async (id: "search.open" | "commands.open") => {
  flushSync(() => offerOf(id, false)?.run());
  await app.until("the search", () => field() !== null);
};
const close = async () => {
  app.key("Escape", { on: field() });
  await app.until("no search", () => field() === null);
};

beforeAll(async () => {
  app = await openApp(["Low tides", "harbour"]);
  app.say("harbour", "idle", [user("When do the tides turn?")]);
  // Nothing of an empty one can be forked.
  app.say("Low tides", "idle", [user("Who is in?")]);
  await app.open("Low tides");
  await app.until("what can be done", () => offerOf("thread.fork", false) !== undefined);
});

it("has what is known here at once, and what was said below it, which moves nothing as it comes", async () => {
  app.server.withhold("search.find");
  await open("search.open");
  await app.fill("Search threads", "tides");
  await app.until("the thread", () => listed().includes("Low tides"));
  const before = listed();
  expect(before.slice(0, 2)).toEqual(["# Threads", "Low tides"]);
  expect(before.at(-1)).toBe("# Said");
  await close();

  const answer: Found = {
    threads: [
      { threadId: ThreadId.make("Low tides"), isNamed: true, hits: [], more: 0 },
      {
        threadId: ThreadId.make("harbour"),
        isNamed: false,
        hits: [
          {
            place: { _tag: "Text", position: 1 },
            who: "person",
            at: 0,
            snippet: { text: "When do the tides turn?", marks: [] },
          },
        ],
        more: 0,
      },
    ],
    isCut: false,
  };
  app.server.answerAgain("search.find", () => answer);
  await open("search.open");
  await app.until("what was said", () => listed().includes("harbour"));
  // The one that is only called so stands above already.
  expect(listed()).toEqual([...before, "harbour", "said"]);
  await close();
});

it("finds commands and settings by words, and only commands behind its sign", async () => {
  await open("search.open");
  await app.fill("Search threads", "appearance");
  await app.until("both", () => listed().includes("# Commands") && listed().includes("# Settings"));
  expect(listed()).toContain("Reset the appearance");
  await app.fill("Search threads", "> appearance");
  await app.until("commands alone", () => !listed().includes("# Settings"));
  expect(listed()).toEqual(["# App", "Reset the appearance"]);
  await close();
});

it("opens with the sign for the list of commands, and does what is chosen once it is gone", async () => {
  await open("commands.open");
  expect(field()?.value).toBe(">");
  expect(listed()).toContain("Fork the thread");
  await app.fill("Search threads", "> fork");
  await app.until("that alone", () => listed().length === 2);
  app.key("Enter", { on: field() });
  await app.until("the fork", () => app.server.asked("threads.fork").length === 1);
  expect(field()).toBeNull();
  // It is not looked for the next time.
  await open("search.open");
  expect(field()?.value).toBe("appearance");
  await close();
});
