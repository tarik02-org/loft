// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import type { Known, Met } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import { waitUntil } from "@loft/domain/testing/waiting";
import { linkOf } from "@loft/plugin-contacts/Contact";
import type { ContactId, ContactLine } from "@loft/plugin-contacts/Contact";
import { Contacts } from "@loft/plugin-contacts/server/Contacts";
import { contactsPlugin } from "@loft/plugin-contacts/server/plugin";
import { People } from "@loft/plugin/server/People";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import { Work } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { beforeEach, expect, layer } from "@effect/vitest";

import { Threads } from "../src/threads/Threads.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { texts } from "./support/plain.ts";
import { projectIn } from "./support/threads.ts";
import { use } from "./support/tools.ts";

const PIER = "https://pier.example";
const at = (id: string, more: Partial<Known> = {}): Known => ({ service: "pier", place: PIER, id, ...more });
const ANNA = at("7", { handle: "anna", name: "Anna Kovalenko", isBot: false });
const ROBOT = at("9", { handle: "deploys", isBot: true });

/** Whom the next call of the pier tells of. */
let people: ReadonlyArray<Met> = [];
beforeEach(() => {
  people = [];
});

const pier = ServerPlugin.make({
  id: "pier",
  name: "Pier",
  description: "",
  layer: Layer.merge(
    Tools.addMade(
      Effect.succeed({
        instructions: "",
        tools: [
          PluginTool.make({
            name: "read",
            category: "read",
            description: "",
            input: Schema.Struct({}),
            run: () => Effect.sync(() => ({ text: "read", people })),
          }),
        ],
      }),
    ),
    People.addMade(
      Effect.succeed({
        service: "pier",
        name: "Pier",
        areNamesKept: false,
        list: Effect.succeed([]),
        me: () => Effect.undefined,
        lookUp: () => Effect.undefined,
        search: () => Effect.succeed([]),
        write: ({ name }, label) => `<${name ?? label}>`,
      }),
    ),
  ),
});
const app = lettingOut([contactsPlugin], Effect.all({ contacts: Contacts, work: Work }));

const talkIn = Effect.fnUntraced(function* (zoneId: ZoneId | null) {
  const project = yield* projectIn(zoneId);
  return yield* thread([], project.id);
});
const met = (known: Known, how: Met["how"] = "seen"): Met => ({ ...known, how });
/** Has the agent of a thread read of these. */
const reads = Effect.fnUntraced(function* (id: ThreadId, ...all: ReadonlyArray<Met>) {
  people = all;
  yield* use(id, "pier__read");
});

const everybody = Effect.flatMap(app.services, ({ contacts }) => contacts.list("person"));
const has =
  (id: string) =>
  ({ handles }: ContactLine) =>
    handles.some(({ who }) => who.id === id);
/** Once the table that follows the threads has them. */
const comes = (id: string, is: (line: ContactLine) => boolean = () => true) =>
  Effect.gen(function* () {
    const all = yield* everybody.pipe(
      waitUntil(`${id} in contacts`, (lines) => lines.some((one) => has(id)(one) && is(one))),
    );
    return yield* Effect.fromNullishOr(all.find(has(id)));
  });
const linkTo = (contactId: ContactId) => `[@Anna](${linkOf(contactId)})`;
const rowsOf = Effect.fnUntraced(function* (handle: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`
    SELECT a.how FROM plugin_contacts.appeared a JOIN plugin_contacts.handles h ON h.id = a.handle_id
    WHERE h.person_id = ${handle} ORDER BY a.said_at
  `;
});

/** All that the agent was told, as the demo model repeats it. */
const told = (id: ThreadId) => Effect.map(say(id, "?"), (items) => texts(items).at(-1) ?? "");

// What the plugin does is in its own tests. Here is what it takes from Loft: calls, deleted threads, what an agent hears.
layer(LoftTest({ plugins: [contactsPlugin, pier, app.plugin] }), { excludeTestServices: true, timeout: "1 minute" })(
  (it) => {
    it.effect("takes in whoever a call told of, each once, with what the service says of them", () =>
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const { id } = yield* talkIn(zoneId);
        yield* reads(id, met(at("a1", { handle: "ann" })), met(at("a2", { handle: "tide-bot" })), met(ROBOT, "given"));
        const [ann, unsaid, robot] = [yield* comes("a1"), yield* comes("a2"), yield* comes("9")];
        yield* reads(id, met(at("a1", { handle: "ann-new" })));
        const renamed = yield* comes("a1", ({ name }) => name === "ann-new");
        const seen = { zoneId, ann, unsaid, robot, renamed, rows: yield* rowsOf("a1") };
        expect(seen.ann).toMatchObject({ name: "ann", isBot: false, isOnlySeen: true });
        expect(seen.ann.handles).toMatchObject([{ serviceName: "Pier", zoneIds: [seen.zoneId] }]);
        // Whatever they are called, nobody has said it.
        expect(seen.unsaid.isBot).toBe(false);
        expect(seen.robot).toMatchObject({ isBot: true, isOnlySeen: false });
        expect(seen.renamed.id).toBe(seen.ann.id);
        expect(seen.rows).toHaveLength(2);
      }),
    );

    it.effect("tells an agent of who writes and who is named, by what its zone knows, and of nobody else", () =>
      Effect.gen(function* () {
        const { contacts, work } = yield* app.services;
        const [office, home] = [yield* talkIn((yield* zone).id), yield* talkIn((yield* zone).id)];
        yield* reads(office.id, met(ANNA), met(at("c1", { handle: "reader" })));
        const { id: contactId } = yield* comes(ANNA.id);
        yield* contacts.save({ contactId, name: "", note: "Leads the tide worker.", isBotSaid: null });
        yield* work.send(office.id, "1", { text: "Can it go out?", standing: null, writer: ANNA });
        yield* (yield* Threads)
          .itemsAfter(office.id, 0)
          .pipe(
            waitUntil("what Anna wrote", (all) =>
              all.some(({ content }) => content._tag === "User" && content.writer !== undefined),
            ),
          );
        const inOffice = yield* told(office.id);
        yield* say(home.id, `Ask ${linkTo(contactId)}`);
        const seen = {
          inOffice,
          atHome: yield* told(home.id),
          found: yield* use(home.id, "contacts__find", { words: "anna" }),
        };
        expect(seen.inOffice).toContain("Leads the tide worker.");
        expect(seen.inOffice).toContain('"anna", ID "7" in Pier, pier.example');
        expect(seen.inOffice).not.toContain("reader");
        // They are known by name in all zones, and by a handle only where that was met.
        expect(seen.atHome).toContain("Leads the tide worker.");
        expect(seen.atHome).not.toContain("pier.example");
        expect(seen.found.text).toContain("No handle is known here");
        expect(seen.found.text).not.toContain("pier.example");
      }),
    );
  },
);
