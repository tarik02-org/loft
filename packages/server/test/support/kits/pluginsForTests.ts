import { query } from "@loft/database/statements";
import { ProviderId } from "@loft/domain/Template";
import { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { makeItemKind } from "@loft/plugin/ItemKind";
import { Asked, Asker } from "@loft/plugin/server/Asker";
import { Engines } from "@loft/plugin/server/Engines";
import { Environments } from "@loft/plugin/server/Environments";
import { Items, readAs } from "@loft/plugin/server/Items";
import { Mentions } from "@loft/plugin/server/Mentions";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Threads } from "@loft/plugin/server/Threads";
import { Tools } from "@loft/plugin/server/Tools";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

/** Its first version called the text something else. */
export const NOTE = makeItemKind({
  plugin: "notes",
  name: "note",
  version: 2,
  data: Schema.Struct({ text: Schema.String }),
  text: ({ text }) => `A note: ${text}`,
  older: (data) => (typeof data === "object" && data !== null && "said" in data ? { text: data["said"] } : data),
});

class Notes extends Context.Service<
  Notes,
  { readonly all: Effect.Effect<ReadonlyArray<string>>; readonly add: (text: string) => Effect.Effect<void> }
>()("test/Notes") {}

export class NotesRpcs extends RpcGroup.make(
  Rpc.make("add", { payload: { text: Schema.String } }),
  /** Whose word would stand behind what this request sets up. */
  Rpc.make("behind", { success: Schema.NullOr(Schema.String) }),
  Rpc.make("all", { success: Schema.Array(Schema.String) }),
  Rpc.make("watch", { success: Schema.Array(Schema.String), stream: true }),
  Rpc.make("tell", { payload: { threadId: ThreadId, key: Schema.String, text: Schema.String } }),
) {}

const NotesLive = Layer.effect(
  Notes,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const all = Effect.map(query(sql<{ text: string }>`SELECT text FROM plugin_notes.notes ORDER BY id`), (rows) =>
      rows.map(({ text }) => text),
    );
    return Notes.of({
      all,
      add: (text) => Effect.asVoid(query(sql`INSERT INTO plugin_notes.notes (text) VALUES (${text})`)),
    });
  }),
);

const Answered = NotesRpcs.middleware(Asked);
const handlers = Answered.toLayer(
  Effect.gen(function* () {
    const notes = yield* Notes;
    const threads = yield* Threads;
    const kept = yield* SubscriptionRef.make(yield* notes.all);
    const add = Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
      yield* notes.add(text);
      yield* SubscriptionRef.set(kept, yield* notes.all);
    });
    return Answered.of({
      behind: () => Effect.map(Asker, ({ standing }) => standing),
      add,
      all: () => notes.all,
      watch: () => SubscriptionRef.changes(kept).pipe(Stream.changes),
      tell: ({ threadId, key, text }) =>
        threads.add(threadId, [{ key, item: NOTE.make({ text }) }], { wakes: true, remember: add({ text }) }),
    });
  }),
);

const tools = Tools.addMade(
  Effect.gen(function* () {
    const notes = yield* Notes;
    return {
      instructions: "Notes are kept with `notes__add`.",
      tools: [
        PluginTool.make({
          name: "list",
          category: "read",
          description: "All notes.",
          input: Schema.Struct({}),
          run: () => Effect.map(notes.all, (all) => all.join(", ") || "none"),
        }),
        PluginTool.make({
          name: "add",
          category: "write",
          description: "Add a note.",
          input: Schema.Struct({ text: Schema.String }),
          run: ({ text }) => Effect.as(notes.add(text), `kept ${text}`),
        }),
      ],
    };
  }),
);

/** Keeps notes: with tables, tools, something to ask from the app, and a service for others. */
export const notesPlugin = ServerPlugin.make({
  id: "notes",
  name: "Notes",
  description: "Keeps notes.",
  tables: {
    migrations: {
      "0001_Notes": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE plugin_notes.notes (id serial PRIMARY KEY, text text NOT NULL)`;
      }),
    },
  },
  layer: Layer.mergeAll(
    tools,
    Items.add(readAs(NOTE, ({ text }) => (text === "" ? null : { notes: ["Read it"], data: { text } }))),
    answers(Answered).pipe(Layer.provide(handlers)),
  ).pipe(Layer.provideMerge(NotesLive)),
});

/** Works with the notes of the other one. */
export const countPlugin = ServerPlugin.make({
  id: "count",
  name: "Count",
  description: "Counts notes.",
  needs: [notesPlugin],
  layer: Tools.addMade(
    Effect.gen(function* () {
      const notes = yield* Notes;
      return {
        instructions: "",
        tools: [
          PluginTool.make({
            name: "notes",
            category: "read",
            description: "How many notes there are.",
            input: Schema.Struct({}),
            run: () => Effect.map(notes.all, ({ length }) => `${length} notes`),
          }),
        ],
      };
    }),
  ),
});

export const brokenPlugin = ServerPlugin.make({
  id: "broken",
  name: "Broken",
  description: "Never starts.",
  layer: Layer.effectDiscard(Effect.die(new Error("no luck"))),
});

/** Waits for a person to turn it on. */
export const shyPlugin = ServerPlugin.make({
  id: "shy",
  name: "Shy",
  description: "Is off at first.",
  isOffAtFirst: true,
  layer: Layer.empty,
});

/** Makes environments under another one's name. */
export const strangePlugin = ServerPlugin.make({
  id: "strange",
  name: "Strange",
  description: "Never starts.",
  layer: Environments.addMade(
    Effect.succeed({
      id: ProviderId.make("notes:1"),
      name: "strange",
      can: { suspend: true, keepsDisk: true },
      gives: [],
      create: () => Effect.succeed(""),
      start: () => Effect.void,
      cool: () => Effect.succeed("disk"),
      destroy: () => Effect.void,
      list: Effect.succeed([]),
      open: () => Effect.die(new Error("There is none")),
    }),
  ),
});

/** Runs an engine under the name of another plugin's. */
export const posingPlugin = ServerPlugin.make({
  id: "posing",
  name: "Posing",
  description: "Never starts.",
  layer: Engines.addMade(Effect.succeed(makeSimpleEngine({ id: "pi", store: new Map() }))),
});
/** Says how items of another plugin read. */
export const readingPlugin = ServerPlugin.make({
  id: "reading",
  name: "Reading",
  description: "Never starts.",
  layer: Items.add(readAs(NOTE, () => null)),
});

const oneTool = (set: string, name: string) =>
  Tools.addMade(
    Effect.succeed({
      set,
      instructions: "",
      tools: [
        PluginTool.make({
          name,
          category: "read",
          description: "Answers its name.",
          input: Schema.Struct({}),
          run: () => Effect.succeed(`this is ${set}/${name}`),
        }),
      ],
    }),
  );

/** Has tools about two things, those about one of them in two parts. */
export const zooPlugin = ServerPlugin.make({
  id: "zoo",
  name: "Zoo",
  description: "Animals and plants.",
  layer: Layer.mergeAll(oneTool("animals", "feed"), oneTool("animals", "count"), oneTool("plants", "water")),
});

/** Calls its tools as the other one does. */
export const gardenPlugin = ServerPlugin.make({
  id: "garden",
  name: "Garden",
  description: "Plants alone.",
  layer: oneTool("plants", "cut"),
});

/** Says that rules for a tool decide who may read what it is about, and has no such tool. */
export const blindPlugin = ServerPlugin.make({
  id: "blind",
  name: "Blind",
  description: "Never starts.",
  layer: Mentions.addMade(
    Effect.succeed([{ kind: "thing", like: "blind/look", read: () => Effect.succeed("a thing") }]),
  ),
});

const DROP = PluginTool.makeAction({
  plugin: "shelf",
  name: "drop",
  does: "drop from the shelf",
});
/** Drops things together, and says itself which of them a person may want to keep. Its tool has a plain name. */
export const shelfPlugin = ServerPlugin.make({
  id: "shelf",
  name: "Shelf",
  description: "Has things on it.",
  layer: Tools.addMade(
    Effect.succeed({
      instructions: "",
      areNamedPlainly: true,
      tools: [
        PluginTool.make({
          name: "drop",
          category: "write",
          description: "Drops things.",
          input: Schema.Struct({ things: Schema.Array(Schema.String) }),
          asks: {
            action: DROP,
            mayBeForOthers: true,
            of: ({ things }, { isForOutside }) =>
              things.includes("wall")
                ? Tool.failed("The wall does not drop")
                : Effect.succeed(
                    things
                      .filter((thing) => isForOutside || thing.startsWith("precious"))
                      .map((thing) => ({ category: "dangerous", target: thing, detail: `The ${thing}` })),
                  ),
          },
          mayRepeat: true,
          run: ({ things }) => Effect.succeed(`dropped ${things.join(" and ")}`),
        }),
      ],
    }),
  ),
});

const asking = (id: string, tool: string, action: typeof DROP) =>
  ServerPlugin.make({
    id,
    name: id,
    description: "Never starts.",
    layer: Tools.addMade(
      Effect.succeed({
        instructions: "",
        areNamedPlainly: true,
        tools: [
          PluginTool.make({
            name: tool,
            category: "write",
            description: "",
            input: Schema.Struct({}),
            asks: { action, of: () => Effect.succeed([]) },
            run: () => Effect.succeed(""),
          }),
        ],
      }),
    ),
  });
/** Asks for leave in the name of another plugin. */
export const borrowingPlugin = asking("borrowing", "drop", DROP);
/** Has a tool that agents would call as one of Loft's own. */
export const readPlugin = asking(
  "read",
  "thread",
  PluginTool.makeAction({ plugin: "read", name: "all", does: "read" }),
);
