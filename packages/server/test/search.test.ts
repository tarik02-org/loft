// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { renderMention } from "@loft/domain/Mention";
import type { SearchFor } from "@loft/domain/Search";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { Requests } from "../src/access/Requests.ts";
import { CallNotes } from "../src/search/CallNotes.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Search } from "../src/search/Search.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedFor, environment, removeProject, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { everywhereSays, ofOwn, ofTool, projectSays } from "./support/policies.ts";
import { itemsOf, lastPosition, projectIn } from "./support/threads.ts";

/** What is found in some threads, as `person: the [word] in it`. */
const find = Effect.fnUntraced(function* (wanted: SearchFor, among: ReadonlyArray<Pick<Thread.Thread, "id">>) {
  const { threads } = yield* (yield* Search).find(wanted);
  return threads.flatMap(({ threadId, hits }) =>
    among.some(({ id }) => id === threadId)
      ? hits.map(({ who, snippet: { text, marks } }) => {
          const marked = marks
            .toReversed()
            .reduce(
              (line, { start, end }) => `${line.slice(0, start)}[${line.slice(start, end)}]${line.slice(end)}`,
              text,
            );
          return `${who}: ${marked}`;
        })
      : [],
  );
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("finds what a person and an agent said, by parts of words, in any case, in Ukrainian and English", () =>
    Effect.gen(function* () {
      const one = yield* thread();
      yield* say(one.id, "Де живе ЇЖАК Степан? See packages/web/src/ThreadListView.tsx");
      const by = (words: string, who?: SearchFor["who"]) =>
        find({ words, ...(who === undefined ? {} : { who }) }, [one]);
      const seen = {
        ukrainian: yield* by("їжак степ", "person"),
        identifier: yield* by("listview", "person"),
        path: yield* by("web/src/thread", "person"),
        both: new Set((yield* by("їжак")).map((line) => line.split(":")[0])),
        notAll: yield* by("їжак лисиця"),
      };
      expect(seen).toEqual({
        ukrainian: ["person: Де живе [ЇЖАК] [Степ]ан? See packages/web/src/ThreadListView.tsx"],
        identifier: ["person: Де живе ЇЖАК Степан? See packages/web/src/Thread[ListView].tsx"],
        path: ["person: Де живе ЇЖАК Степан? See packages/[web/src/Thread]ListView.tsx"],
        both: new Set(["agent", "person"]),
        notAll: [],
      });
    }),
  );

  it.effect("takes signs that mean something to a database for themselves", () =>
    Effect.gen(function* () {
      const signs = yield* thread();
      yield* say(signs.id, String.raw`up 100%zq, snake_zq, it's "zq" & !zq | zq:* <-> (zq) \zq`);
      const plain = yield* thread();
      yield* say(plain.id, "up 1005zq, snakeXzq, zq");
      const among = [signs, plain];
      const seen: Record<string, number> = {};
      for (const words of [
        "0%zq",
        "snake_zq",
        "it's",
        '"zq"',
        "& !zq",
        "zq:*",
        "<->",
        "(zq)",
        String.raw`\zq`,
        "%",
        "'; --",
      ]) {
        seen[words] = (yield* find({ words, who: "person" }, among)).length;
      }
      expect(seen).toEqual({
        "0%zq": 1,
        snake_zq: 1,
        "it's": 1,
        '"zq"': 1,
        "& !zq": 1,
        "zq:*": 1,
        "<->": 1,
        "(zq)": 1,
        [String.raw`\zq`]: 1,
        // A single sign is not looked for alone.
        "%": 0,
        "'; --": 0,
      });
    }),
  );

  it.effect("finds calls by command and path, and neither by their output nor by what they wrote", () =>
    Effect.gen(function* () {
      const one = yield* thread([yield* environment((yield* zone).id)]);
      yield* say(one.id, call("bash", { command: "echo quokka | tr k z" }));
      yield* say(one.id, call("write", { at: "workspace", path: "/workspace/wombat.md", content: "numbat inside" }));
      const tool = (words: string) => find({ words, who: "tool" }, [one]);
      const { threads } = yield* (yield* Search).find({ words: "quokka", who: "tool" });
      const place = threads.find(({ threadId }) => threadId === one.id)?.hits[0]?.place;
      const item = (yield* itemsOf(one.id)).find(({ position }) => position === place?.position);
      const command = yield* tool("quokka tr");
      const output = yield* tool("quozza");
      const path = yield* tool("wombat.md");
      const content = yield* tool("numbat");
      const callId = {
        found: place?._tag === "Call" ? place.callId : undefined,
        is: item?.content._tag === "Assistant" ? item.content.toolCalls[0]?.callId : undefined,
      };
      expect(command).toHaveLength(1);
      expect(path).toHaveLength(1);
      expect({ output, content }).toEqual({ output: [], content: [] });
      expect(callId.found).toBeDefined();
      expect(callId.found).toBe(callId.is);
    }),
  );

  it.effect("does not take the parts of a word for the word", () =>
    Effect.gen(function* () {
      const one = yield* thread();
      yield* say(one.id, "vqvq");
      const found = { whole: yield* find({ words: "vqvq v" }, [one]), longer: yield* find({ words: "vqvqv" }, [one]) };
      expect(found.whole).toHaveLength(2);
      expect(found.longer).toEqual([]);
    }),
  );

  it.effect("shows a person the words of a reply, and an agent the reply as it was written", () =>
    Effect.gen(function* () {
      const one = yield* thread();
      const reply = '<reply to="harbour-18" on="274">The tapir is at sea.</reply>';
      yield* say(one.id, `= ${reply}`);
      const wanted = { words: "tapir", who: "agent" } as const;
      const place = { threadId: one.id, projectId: one.projectId, zoneId: (yield* zone).id };
      const { threads } = yield* (yield* Search).find(wanted, place);
      const read = threads.flatMap(({ hits }) => hits.map(({ snippet }) => snippet.text));
      expect(yield* find(wanted, [one])).toEqual(["agent: The [tapir] is at sea."]);
      expect(read).toEqual([reply]);
    }),
  );

  it.effect("groups by thread, finds titles, and keeps to the projects it is given", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const search = yield* Search;
      const one = yield* thread();
      for (const text of ["capybara 1", "capybara 2", "capybara 3", "capybara 4"]) {
        yield* say(one.id, text);
      }
      const other = yield* thread();
      yield* threads.update(other.id, { title: "About a Capybara" });
      const found = yield* search.find({ words: "capybara", who: "person" });
      const all = yield* search.find({ words: "capybara" });
      const within = yield* search.find({ words: "capybara", projectIds: [other.projectId] });
      yield* removeProject(one.projectId);
      const group = found.threads.map(({ hits, more }) => ({ hits: hits.map(({ snippet }) => snippet.text), more }));
      const saidBy = found.threads.map(({ threadId }) => threadId === other.id);
      const named = all.threads.map(({ threadId, isNamed }) => [threadId === other.id, isNamed]);
      const titleOnly = all.threads[0]?.hits;
      const elsewhere = within.threads.map(({ threadId }) => threadId === other.id);
      const gone = (yield* search.find({ words: "capybara", who: "person" })).threads;
      expect(group).toEqual([{ hits: ["capybara 4", "capybara 3", "capybara 2"], more: 1 }]);
      expect(saidBy).toEqual([false]);
      expect(named).toEqual([
        [true, true],
        [false, false],
      ]);
      expect(titleOnly).toEqual([]);
      expect(elsewhere).toEqual([true]);
      expect(gone).toEqual([]);
    }),
  );

  it.effect("keeps search in the family and decides wider search separately from following a link", () =>
    Effect.gen(function* () {
      const { id } = yield* zone;
      const root = yield* projectIn(id, { name: "unlisted grandparent" });
      const parent = yield* projectIn(id, { parentId: root.id });
      const mine = yield* thread([], parent.id);
      const near = yield* thread([], parent.id);
      const other = yield* thread([], root.id);
      yield* say(near.id, "marigold beside");
      yield* say(other.id, "marigold elsewhere");
      yield* say(near.id, `Sunflower ${renderMention({ kind: "thread", id: other.id, label: "Private description" })}`);
      const link = `loft:thread/${other.id}`;
      const ask = (name: string, input: Record<string, unknown>) =>
        Effect.map(say(mine.id, call(name, input)), (items) => resultOf(items));
      const found = yield* ask("search_threads", { words: "marigold" });
      expect(found?.text).toContain("marigold beside");
      expect(found?.text).not.toContain("marigold elsewhere");
      expect((yield* ask("search_threads", { words: "Sunflower" }))?.text).not.toContain("Private description");
      expect((yield* ask("read_mention", { link: `loft:thread/${near.id}` }))?.text).not.toContain(other.id);
      expect((yield* ask("search_threads", { words: "unlisted grandparent" }))?.text).not.toContain(near.id);
      expect((yield* ask("start_options", { project: "unlisted" }))?.text).not.toContain(root.id);
      expect((yield* ask("read_mention", { link: `loft:project/${parent.id}` }))?.text).not.toContain(root.name);

      yield* projectSays(mine.projectId, ofOwn("thread.search", "allow"), ofOwn("thread.read", "never"));
      const wide = { scope: "everywhere" };
      expect((yield* ask("search_threads", { words: "marigold", ...wide }))?.text).toContain("marigold elsewhere");
      expect((yield* ask("start_options", { project: "unlisted", ...wide }))?.text).toContain(root.name);
      expect((yield* ask("read_thread", { thread: link, position: 1 }))?.isError).toBe(true);
      expect((yield* ask("read_mention", { link }))?.isError).toBe(true);
      expect((yield* ask("goes_by", { messages: [`loft:message/${other.id}/1`] }))?.isError).toBe(true);
      yield* projectSays(mine.projectId, ofOwn("thread.search", "never"), ofOwn("thread.read", "allow"));
      expect((yield* ask("search_threads", { words: "marigold", ...wide }))?.isError).toBe(true);
      expect((yield* ask("read_mention", { link }))?.text).toContain("marigold elsewhere");
    }),
  );

  it.effect("asks for wider search and discards leave to read a project that has moved", () =>
    Effect.gen(function* () {
      const requests = yield* Requests;
      const { id } = yield* zone;
      const mine = yield* thread([], null, id);
      const other = yield* thread([], null, id);
      const root = yield* projectIn(id);
      yield* say(other.id, "tides at midnight");

      const before = yield* lastPosition(mine.id);
      const search = yield* askedFor(mine.id, call("search_threads", { words: "tides", scope: "everywhere" }));
      expect(search.ask).toMatchObject({ action: { kind: "thread.search", target: id } });
      yield* requests.answer(search.id, { _tag: "Declined" });
      expect(resultOf(yield* settled(mine.id, before))?.isError).toBe(true);

      const position = yield* lastPosition(mine.id);
      const read = yield* askedFor(mine.id, call("read_mention", { link: `loft:thread/${other.id}` }));
      expect(read.ask).toMatchObject({ action: { kind: "thread.read", target: other.id } });
      yield* (yield* Projects).move(other.projectId, root.id);
      yield* requests.answer(read.id, { _tag: "Approved" });
      const result = resultOf(yield* settled(mine.id, position));
      expect(result?.isError).toBe(true);
      expect(result?.text).not.toContain("tides at midnight");
    }),
  );

  it.effect("lets an agent find and read threads of its zone, and none of another", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const mine = yield* thread([env]);
      const near = yield* thread([], mine.projectId);
      yield* say(near.id, "the okapi eats at noon");
      const far = yield* thread([yield* environment((yield* zone).id)]);
      yield* say(far.id, "the okapi sleeps at midnight");
      yield* (yield* Threads).update(far.id, { title: "okapi of others" });
      const position = yield* lastPosition(near.id);
      const early = (yield* say(mine.id, "remember the tapir for later"))[0]?.position ?? 0;
      const ask = (name: string, input: Record<string, unknown>) =>
        Effect.map(say(mine.id, call(name, input)), (items) => resultOf(items));
      const seen = {
        ids: { near: near.id, far: far.id, mine: mine.id },
        search: yield* ask("search_threads", { words: "OKAPI" }),
        searches: yield* find({ words: "search_threads", who: "tool" }, [mine]),
        own: yield* ask("search_threads", { words: "for later" }),
        read: yield* ask("read_thread", { position: early, around: 0 }),
        near: yield* ask("read_thread", { thread: `loft:thread/${near.id}`, position, around: 1 }),
        far: yield* ask("read_thread", { thread: `loft:thread/${far.id}`, position: 1 }),
      };
      expect(seen.search?.text).toContain(`loft:thread/${seen.ids.near}`);
      expect(seen.search?.text).toContain("the okapi eats at noon");
      expect(seen.search?.text).not.toContain("midnight");
      expect(seen.search?.text).not.toContain("okapi of others");
      // Nobody looks for searches.
      expect(seen.searches).toEqual([]);
      expect(seen.own?.text).toContain("This conversation");
      expect(seen.own?.text).toContain("remember the tapir for later");
      expect(seen.read?.text).toContain("remember the tapir for later");
      expect(seen.near).toMatchObject({ isError: false });
      expect(seen.near?.text).toContain("the okapi eats at noon");
      expect(seen.far).toMatchObject({ isError: true });
      expect(seen.far?.text).not.toContain("midnight");
    }),
  );

  it.effect("reads no more of a thread at once than an agent has room for", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const one = yield* thread();
      // The demo model would take minutes to say as much.
      const other = yield* thread([], one.projectId);
      const long = "word ".repeat(600);
      yield* sql`
        INSERT INTO items (branch_id, position, kind, head, created_at)
        SELECT b.id, n, 'User', jsonb_build_object('_tag', 'User', 'text', 'turn ' || n || ': ' || ${long}::text), ${yield* now}
        FROM branches b, generate_series(101, 200) n WHERE b.thread_id = ${other.id}
      `;
      const input = { thread: `loft:thread/${other.id}`, position: 150, around: 25 };
      const text = resultOf(yield* say(one.id, call("read_thread", input)))?.text ?? "";
      expect(text.length).toBeLessThan(41_000);
      expect(text).toContain("turn 150:");
      expect(text).toContain("turn 146:");
      expect(text).toContain("turn 154:");
      expect(text).not.toContain("turn 126:");
    }),
  );

  it.effect("finds at a call why it was allowed", () =>
    Effect.gen(function* () {
      const one = yield* thread([yield* environment((yield* zone).id)]);
      const ran = yield* say(one.id, call("bash", { command: "echo tides" }));
      const callId = ran.flatMap(({ content }) => (content._tag === "Assistant" ? content.toolCalls : []))[0]?.callId;
      const action = { kind: "command.run", target: "studio", detail: "echo tides" } as const;
      const approver = { name: "Small model", reason: "you asked about the walrus" };
      yield* (yield* Requests).ask(
        { threadId: one.id, callId: callId ?? CallId.make(""), key: "run", ask: { _tag: "Approval", action } },
        Effect.succeed({ _tag: "Answered", answer: { _tag: "Approved", approver } }),
      );
      const notes = yield* (yield* CallNotes).ofThread(one.id);
      const found = yield* (yield* Search).inThread(one.id, "The Walrus", { notes });
      expect(found).toEqual([{ place: { _tag: "Call", position: expect.any(Number), callId }, count: 1 }]);
    }),
  );

  it.effect("finds a phrase in all that a thread shows, by the places of its rows", () =>
    Effect.gen(function* () {
      const search = yield* Search;
      const one = yield* thread([yield* environment((yield* zone).id)]);
      const [first] = yield* say(one.id, "A **bold  dugong** and a [dugong](https://dugong.example) `Dugong`");
      const ran = yield* say(one.id, call("bash", { command: "echo DUGONG; echo one dugong" }));
      const callId = ran.flatMap(({ content }) => (content._tag === "Assistant" ? content.toolCalls : []))[0]?.callId;
      const all = yield* search.inThread(one.id, "dugong");
      const inRow = yield* search.inThread(one.id, "Bold dugong AND");
      const [next] = yield* say(one.id, "another dugong");
      const message = all.find(({ place }) => place.position === first?.position);
      const command = all.find(({ place }) => place._tag === "Call" && place.callId === callId);
      const phrase = inRow[0]?.place.position === first?.position;
      const later = (yield* search.inThread(one.id, "another dugong"))[0]?.place.position === next?.position;
      // As it is drawn: without the address of the link.
      expect(message).toMatchObject({ place: { _tag: "Text" }, count: 3 });
      // Twice in the command, and twice in what it printed.
      expect(command?.count).toBe(4);
      expect({ phrase, later }).toEqual({ phrase: true, later: true });
    }),
  );

  it.effect("goes by policies before an agent searches", () =>
    Effect.gen(function* () {
      yield* everywhereSays(ofTool("loft/search_threads", "never"));
      const one = yield* thread();
      const answer = resultOf(yield* say(one.id, call("search_threads", { words: "test" })));
      yield* everywhereSays();
      expect(answer).toMatchObject({ isError: true });
      expect(answer?.text).toContain("do not allow this");
    }),
  );
});
