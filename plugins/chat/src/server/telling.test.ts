import { CallId } from "@loft/domain/CallId";
import { BranchId } from "@loft/domain/Thread";
import { PluginId } from "@loft/domain/Plugin";
import type { ItemContent, ThreadEvent, Turn } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { refusalOf } from "./notes.ts";
import { begun, givenIn, mayWriteFirst, mayWriteToPerson, NOWHERE, tellFrom } from "./telling.ts";
import type { Told } from "./telling.ts";

const branchId = BranchId.make("b");
const HERE = "chat:here:1";
const place = (key: string) => ({ plugin: PluginId.make("chat"), key, name: `#${key}` });

const user = (sentAs?: string, from?: "outside"): ItemContent => ({
  _tag: "User",
  text: '<reply to="pier">Not what an agent wrote.</reply>',
  ...(sentAs === undefined ? {} : { sentAs }),
  ...(from === undefined ? {} : { from }),
});
const answer = (text: string): Extract<ItemContent, { readonly _tag: "Assistant" }> => ({
  _tag: "Assistant",
  text,
  thinking: "",
  toolCalls: [],
  error: null,
});
const cutAt = (text: string): ItemContent => ({ ...answer(text), stopped: true });
const turns = (state: Turn["state"], ...items: ReadonlyArray<readonly [number, ItemContent]>): ThreadEvent => ({
  _tag: "Turns",
  branchId,
  after: 0,
  turns: [
    {
      ordinal: 1,
      first: 1,
      state,
      startedAt: 0,
      endedAt: null,
      usage: {},
      isShared: false,
      places: [place("here")],
      context: null,
      items: items.map(([position, content]) => ({ position, content, createdAt: 0, parts: [] })),
    },
  ],
});
const live = (text: string | null): ThreadEvent => ({
  _tag: "Live",
  live: { partial: text === null ? null : answer(text), tools: [] },
});
const rests: ThreadEvent = { _tag: "State", state: "idle" };

const told = (...events: ReadonlyArray<ThreadEvent>): ReadonlyArray<Told> => {
  let state = begun(null, null);
  return events.flatMap((event) => {
    const [next, all] = tellFrom(state, event);
    state = next;
    return all;
  });
};
/** What stands at each place in the end, in the order in which it got there. */
const written = (...events: ReadonlyArray<ThreadEvent>): ReadonlyArray<string> => {
  const done: Array<string> = [];
  let now: Array<string> = [];
  for (const one of told(...events)) {
    if (one._tag === "Begins") {
      now[one.nth] = `${one.reply.to}: `;
    } else if (one._tag === "Text") {
      now[one.nth] += one.text;
    } else if (one._tag === "Anew") {
      now = now.slice(0, one.from);
    } else if (one._tag === "Whole") {
      expect(now).toEqual(one.replies.map(({ to, text }) => `${to}: ${text}`));
      done.push(...now);
      now = [];
    }
  }
  expect(now).toEqual([]);
  return done;
};

const asked = [1, user(HERE)] as const;
const SIX = '<reply to="here">The tide turns at six.</reply>';

it("tells a reply as it grows, nothing of it twice, and nothing of the words around it", () => {
  const all = told(
    turns("running", asked),
    live('I look. <reply to="he'),
    live('I look. <reply to="here">The tide'),
    live('I look. <reply to="here">The tide turns</re'),
    turns("done", [2, answer('I look. <reply to="here">The tide turns at six.</reply> So much for that.')]),
    live(null),
    rests,
  );
  expect(all.flatMap((one) => (one._tag === "Text" ? [one.text] : []))).toEqual(["The tide", " turns", " at six."]);
  expect(all.map(({ _tag }) => _tag)).toEqual([
    "Reached",
    "Passed",
    "Begins",
    "Text",
    "Text",
    "Text",
    "Ends",
    "Whole",
    "Over",
    "Rests",
  ]);
  expect(all.find(({ _tag }) => _tag === "Whole")).toMatchObject({ cursor: { branchId, position: 2 } });
});

it("tells each place what is for it, also between the calls of the agent", () => {
  expect(
    written(
      turns(
        "done",
        asked,
        [2, answer('<reply to="here">I look.</reply>')],
        [3, answer("Only for Loft.")],
        [4, answer(`${SIX}\n<reply to="pier">Mind the tide.</reply>`)],
      ),
      rests,
    ),
  ).toEqual(["here: I look.", "here: The tide turns at six.", "pier: Mind the tide."]);
});

it("leaves to Loft what is for the agent of another thread, and counts on without it", () => {
  const all = told(turns("done", asked, [2, answer(`<reply to="agent:3f2a9c1e">It is lit.</reply>\n${SIX}`)]), rests);
  expect(all.flatMap((one) => (one._tag === "Begins" ? [[one.nth, one.reply.to]] : []))).toEqual([[0, "here"]]);
});

it("tells the first of several while the second is written", () => {
  const all = told(turns("running", asked), live(`${SIX}\n<reply to="pier">Mind`));
  expect(all.slice(2).map(({ _tag }) => _tag)).toEqual(["Begins", "Text", "Ends", "Begins", "Text"]);
});

it("takes nothing for a reply that somebody else wrote", () => {
  expect(written(turns("done", [1, user(HERE, "outside")], [2, answer("Well.")]), rests)).toEqual([]);
});

it("begins a reply anew when the model does", () => {
  expect(
    written(
      turns("running", asked),
      live('<reply to="here">The tide'),
      live(""),
      live('<reply to="here">At six'),
      turns("done", [2, answer('<reply to="here">At six.</reply>')]),
      rests,
    ),
  ).toEqual(["here: At six."]);
  // It has another place in mind.
  expect(
    written(
      turns("running", asked),
      live('<reply to="here">The tide'),
      turns("done", [2, answer('<reply to="pier">The tide.</reply>')]),
      rests,
    ),
  ).toEqual(["pier: The tide."]);
});

it("tells nothing of a reply that was cut off, once the agent says it anew", () => {
  const cut = cutAt('<reply to="here">The tide tu');
  // As it is after a server died: the half is in the thread, and the whole after it.
  expect(written(turns("done", asked, [2, cut], [3, answer(SIX)]), rests)).toEqual(["here: The tide turns at six."]);
  expect(
    written(
      turns("running", asked, [2, cut]),
      live('<reply to="here">The'),
      live('<reply to="here">The sea turns'),
      turns("done", [3, answer('<reply to="here">The sea turns.</reply>')]),
      rests,
    ),
  ).toEqual(["here: The sea turns."]);
  // One that was whole in it is said again too, and stands there once.
  expect(
    written(turns("done", asked, [2, cutAt(`${SIX} <reply to="pier">Mi`)], [3, answer(`${SIX} Done.`)]), rests),
  ).toEqual(["here: The tide turns at six."]);
  // Where nothing comes after it, the half is all there is.
  expect(written(turns("stopped", asked, [2, cut]), rests)).toEqual(["here: The tide tu"]);
});

it("takes back what the agent began to say and did not keep", () => {
  expect(written(turns("running", asked), live('<reply to="here">The tide'), turns("failed"), rests)).toEqual([]);
});

it("ends a reply that is not closed with its message", () => {
  expect(written(turns("done", asked, [2, answer('<reply to="here">Six.')], [3, answer("No more.")]), rests)).toEqual([
    "here: Six.",
  ]);
});

it("hands links of Loft on whole, and no half of one", () => {
  const link = "[@Pier](loft:thread/00000000-0000-4000-8000-000000000001)";
  const all = told(
    turns("running", asked),
    live(`<reply to="here">See ${link.slice(0, 20)}`),
    live(`<reply to="here">See ${link}`),
  );
  expect(all.flatMap((one) => (one._tag === "Text" ? [one.text] : []))).toEqual(["See ", link]);
});

/** What of a reply is handed on as it grows so. */
const texts = (...pieces: ReadonlyArray<string>) =>
  told(turns("running", asked), ...pieces.map((piece) => live(`<reply to="here">${piece}`))).flatMap((one) =>
    one._tag === "Text" ? [one.text] : [],
  );
it("hands a mention on once it is there, and by all that stands before it", () => {
  expect(
    texts("Six, <", "Six, <mention", 'Six, <mention id="50', 'Six, <mention id="502"/', 'Six, <mention id="502"/>.'),
  ).toEqual(["Six,", " ", "[@502](loft:chat/person/502)."]);
  // What makes code of it came long before.
  expect(texts("```\nSix\n", '```\nSix\n<mention id="502"/>')).toEqual(["```\nSix", '\n<mention id="502"/>']);
});

const personLink = (id: string) => `[@${id}](loft:contacts/person/${id})`;
const userSays = (text: string, more: object = {}): ItemContent => ({ _tag: "User", text, ...more });

it("knows whom the person has named in the thread, and that nobody is called at the word of others", () => {
  const [first] = tellFrom(
    begun(null, null),
    turns(
      "done",
      [
        1,
        userSays(
          `Ask ${personLink("anna")} and ${personLink("anna")}, see [@Pier](loft:thread/00000000-0000-4000-8000-000000000001)`,
        ),
      ],
      [2, userSays(`Or ${personLink("robin")}`, { from: "outside" })],
      [3, userSays(`> ${personLink("gil")}`, { forwarded: { name: "Gil" } })],
      [4, userSays(`And ${personLink("mira")}`, { from: "automation", isPersons: true })],
    ),
  );
  const given = [personLink("anna"), personLink("mira")];
  const { turn = NOWHERE } = first;
  expect(turn.given).toEqual(given);
  expect(givenIn({ ...turn, isPersonsAlone: true })).toEqual(given);
  expect(givenIn({ ...turn, isPersonsAlone: false })).toEqual([]);
  // The next turn knows them too, also once another server goes on with it.
  const [next] = tellFrom(begun({ branchId, position: 4 }, turn), {
    _tag: "Turns",
    branchId,
    after: 4,
    turns: [
      {
        ordinal: 2,
        first: 5,
        state: "running",
        startedAt: 0,
        endedAt: null,
        usage: {},
        isShared: false,
        context: null,
        items: [],
      },
    ],
  });
  expect(next.turn).toMatchObject({ ordinal: 2, given });
});

it("knows of a turn who wrote in it and where it is from, also when it is told on from the middle", () => {
  const all = told(turns("done", asked, [2, answer("I")], [3, user("chat:pier:2", "outside")]), rests);
  const over = all.find((one) => one._tag === "Over");
  expect(over).toMatchObject({
    how: "done",
    turn: { ordinal: 1, places: ["here"], hasPerson: true, lastSentAs: "chat:pier:2", isPersonsAlone: true },
  });
  const kept = { ordinal: 1, hasPerson: true, lastSentAs: HERE };
  const [, more] = tellFrom(begun({ branchId, position: 2 }, kept), turns("stopped", [3, answer(SIX)]));
  expect(more.find((one) => one._tag === "Over")).toMatchObject({
    how: "stopped",
    turn: { ...kept, places: ["here"] },
  });
});

const mayAfter = (...items: ReadonlyArray<ItemContent>) => {
  const numbered = items.map((content, index) => [index + 1, content] as const);
  const [{ turn = NOWHERE }] = tellFrom(begun(null, null), turns("running", ...numbered));
  return mayWriteFirst(turn);
};
it("may write first in a turn that only goes on, until something else comes into it", () => {
  const woken: ItemContent = { _tag: "Wake", happenings: [] };
  const restarted: ItemContent = { _tag: "Restart", calls: [], said: [] };
  const emitted: ItemContent = {
    _tag: "Wake",
    happenings: [{ _tag: "Emitted", call: "call-1", at: "now", text: "Six" }],
  };
  expect([mayAfter(woken), mayAfter(restarted, answer("I")), mayAfter(woken, user(HERE))]).toEqual([true, true, true]);
  // What tells of others in a place comes as the first, and may come later too.
  const note: ItemContent = { _tag: "User", text: "2 messages", from: "automation", note: "2 messages in #Pier" };
  expect([mayAfter(note), mayAfter(woken, note), mayAfter(emitted), mayAfter(woken, emitted)]).toEqual([
    false,
    false,
    false,
    false,
  ]);
  expect(mayAfter(note, restarted)).toBe(false);
});

const isCorrecting = (...items: ReadonlyArray<ItemContent>) => {
  const numbered = items.map((content, index) => [index + 1, content] as const);
  const [{ turn = NOWHERE }] = tellFrom(begun(null, null), turns("running", ...numbered));
  return turn.isCorrecting === true;
};
it("knows that its agent was told of a refusal, until somebody asks for something", () => {
  const automatic = { _tag: "User", text: "It is noon", from: "automation" } as const;
  const refusal: ItemContent = { ...automatic, ...refusalOf([{ why: "It is not there.", called: "#Pier" }]) };
  expect([isCorrecting(refusal), isCorrecting(refusal, answer("I"), automatic)]).toEqual([true, true]);
  expect([isCorrecting({ ...automatic, note: "2 messages in #Pier" }), isCorrecting(refusal, user())]).toEqual([
    false,
    false,
  ]);
  expect(isCorrecting(refusal, user(HERE, "outside"))).toBe(false);
});

const turnOf = (ordinal: number, content: ItemContent): ThreadEvent => {
  const event = turns(ordinal === 1 ? "done" : "running", [ordinal, content]);
  return event._tag === "Turns"
    ? { ...event, turns: event.turns.map((turn) => Object.assign({}, turn, { ordinal, first: ordinal })) }
    : event;
};
/** Whether it may write to the person in the second of two turns. */
const mayInSecond = (first: ItemContent, second: ItemContent) => {
  const [before] = tellFrom(begun(null, null), turnOf(1, first));
  const [{ turn = NOWHERE }] = tellFrom(before, turnOf(2, second));
  return mayWriteToPerson(turn);
};
it("may write to the person as work of theirs goes on by what it waited for, and not by anything else", () => {
  const ended: ItemContent = {
    _tag: "Outcome",
    callId: CallId.make("a"),
    call: "call-1",
    name: "bash",
    state: "done",
    text: "Six",
  };
  const happened: ItemContent = {
    _tag: "Wake",
    happenings: [{ _tag: "Emitted", call: "call-1", at: "now", text: "Six" }],
  };
  const automation: ItemContent = { _tag: "User", text: "Look", from: "automation" };
  expect(mayInSecond(user(), ended)).toBe(true);
  expect([mayInSecond(user(), happened), mayInSecond(user(), automation), mayInSecond(automation, ended)]).toEqual([
    false,
    false,
    false,
  ]);
});
