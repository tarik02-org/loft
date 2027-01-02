import { PluginActionKind } from "@loft/domain/Access";
import { CallId } from "@loft/domain/CallId";
import { EnvironmentId } from "@loft/domain/Environment";
import { BUILT_IN } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import type { Saying, Thing } from "@loft/domain/Permission";
import { ProjectId } from "@loft/domain/Project";
import type { Answer, Ask } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { GivenCredentials } from "../credentials/GivenCredentials.ts";
import { KeyLeaves } from "../credentials/KeyLeaves.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import { makeAccess } from "./AccessLive.ts";
import { Approving } from "./Approving.ts";
import { Requests } from "./Requests.ts";
import { SaidByHand } from "./SaidByHand.ts";

const call = { threadId: ThreadId.make("thread"), callId: CallId.make("call") };
const levelCalled = (wanted: string) => BUILT_IN.find(({ name }) => name === wanted);

/** Loft where nobody has said anything, so that an environment is asked for, and a person who answers so. */
const answering = (
  answer: Answer,
  asked: Array<Ask>,
  {
    level = levelCalled("Standard"),
    forTurn = [],
    decide = () => Effect.undefined,
    programs,
  }: {
    readonly level?: Level | undefined;
    readonly forTurn?: ReadonlyArray<Saying>;
    readonly decide?: Approving["Service"]["decide"];
    /** Others who have a hand in the turn. */
    readonly programs?: ReadonlyArray<string>;
  } = {},
) =>
  Layer.mergeAll(
    Layer.mock(Approving, { decide, goesBy: () => Effect.succeed([]), titleOf: () => undefined }),
    Layer.mock(Catalog, { toolWords: Effect.succeed([]) }),
    Layer.mock(Ceilings, {
      of: () => Effect.succeed(programs === undefined ? undefined : ({ programs } as never)),
      isForOthers: () => Effect.succeed(programs !== undefined),
      levels: () => (level === undefined ? Effect.die(new Error("There is no such level")) : Effect.succeed([level])),
    }),
    Layer.mock(Changes, { server: "this one", topics: Stream.never }),
    Layer.mock(CredentialUses, {}),
    Layer.mock(GivenCredentials, {}),
    Layer.mock(KeyLeaves, { decideBy: () => Effect.void }),
    Layer.mock(Projects, {
      equipped: () => Effect.succeed({ own: { id: PROJECT, zoneId: null }, parents: [] } as never),
      // In one zone, where no policy says anything.
      saidIn: () => Effect.succeed([]),
    }),
    Layer.mock(Requests, {
      // An approver looks first, if one may.
      ask: ({ ask }, before = Effect.undefined) =>
        Effect.map(before, () => {
          asked.push(ask);
          return answer;
        }),
    }),
    Layer.mock(SaidByHand, { here: () => Effect.succeed({ keptAt: () => [], forTurn }) }),
    Layer.mock(Threads, {
      get: () => Effect.succeed({ projectId: PROJECT } as never),
      meta: () => Effect.succeed({ projectId: PROJECT } as never),
      workFrom: () => Effect.succeed([{ projectId: PROJECT }] as never),
    }),
  );
const PROJECT = ProjectId.make("project");
const FOLDERS = { environmentId: EnvironmentId.make("nimbus"), folders: [{ path: "/work/tides" }] };

it.effect("asks for an environment with the folders in it, and answers with those that the person wants", () =>
  Effect.gen(function* () {
    const asked: Array<Ask> = [];
    const leaveAfter = (answer: Answer) =>
      makeAccess().pipe(
        Effect.flatMap(({ check }) =>
          check(call, {
            kind: "environment.attach",
            target: "nimbus",
            detail: "To see",
            about: "Starts in /work/tides",
            folders: FOLDERS,
          }),
        ),
        Effect.provide(answering(answer, asked)),
      );
    const same = yield* leaveAfter({ _tag: "Approved" });
    const another = yield* leaveAfter({ _tag: "Approved", folders: ["/work/harbour"] });
    const refused = yield* Effect.flip(leaveAfter({ _tag: "Declined" }));
    expect(asked[0]).toMatchObject({ _tag: "Approval", about: "Starts in /work/tides", folders: FOLDERS });
    expect(same.folders).toEqual(["/work/tides"]);
    expect(another.folders).toEqual(["/work/harbour"]);
    expect(refused.message).toContain("declined");
  }),
);

it.effect("shows the person what goes out with a call of a tool", () =>
  Effect.gen(function* () {
    const asked: Array<Ask> = [];
    const pictures = [{ name: "light.png", mark: "a", file: { projectId: PROJECT, place: null, path: "light.png" } }];
    const comment = Effect.flatMap(makeAccess(), ({ check }) =>
      check(call, {
        kind: "tool.call",
        target: "pulls/comment",
        detail: "{}",
        of: { tool: "pulls/comment", category: "write" },
        pictures,
      }),
    );
    yield* Effect.provide(comment, answering({ _tag: "Approved" }, asked, { level: levelCalled("Ask first") }));
    expect(asked).toMatchObject([{ _tag: "Approval", pictures }]);
  }),
);

/** What the person has said by hand. */
const allowing = (thing: Thing): Saying => ({
  by: { kind: "hand", name: "" },
  lines: [{ thing, word: "allow" }],
});
const LETTER = { service: "Slack", to: "#tide-worker", within: "Harbour", as: "mira" };
const TARGET = "harbour#tide-worker";
/** Something that is sent as the person, by a tool of a plugin. */
const sending = Effect.fnUntraced(function* (
  answer: Answer,
  asked: Array<Ask>,
  around: Parameters<typeof answering>[2] = {},
) {
  const send = Effect.flatMap(makeAccess(), ({ checkAll }) =>
    checkAll(call, [
      {
        kind: PluginActionKind.make("slack.send"),
        target: TARGET,
        detail: "After six",
        of: { tool: "slack/send", category: "dangerous" },
        letter: LETTER,
      },
    ]),
  );
  return yield* Effect.provide(send, answering(answer, asked, around));
});

it.effect("asks before anything is sent as the person, on every level, and hands on what they made of it", () =>
  Effect.gen(function* () {
    const asked: Array<Ask> = [];
    const approved = { _tag: "Approved" } as const;
    const decided: Array<string> = [];
    const same = yield* sending(approved, asked, {
      decide: ({ action }) => Effect.sync(() => void decided.push(action.target)),
    });
    const another = yield* sending({ ...approved, letter: "At seven" }, asked, { level: levelCalled("Full access") });
    expect([same.letter, another.letter]).toEqual([undefined, "At seven"]);
    // It is for them alone to say, and not for whoever answers in their place.
    expect(decided).toEqual([]);
    expect(asked).toHaveLength(2);
    for (const ask of asked) {
      expect(ask).toMatchObject({
        letter: LETTER,
        action: { detail: "After six" },
        // Anything wider would not count.
        asked: {
          steps: [[{ _tag: "Tool", tool: "slack/send", target: TARGET }], [{ _tag: "Tool", tool: "slack/send" }]],
        },
      });
    }
  }),
);

it.effect("sends without a question only where the person has named the tool or the place", () =>
  Effect.gen(function* () {
    const countOf = Effect.fnUntraced(function* (thing: Thing) {
      const asked: Array<Ask> = [];
      yield* sending({ _tag: "Approved" }, asked, { forTurn: [allowing(thing)] });
      return asked.length;
    });
    expect(yield* countOf({ _tag: "Tool", tool: "slack/send", target: TARGET })).toBe(0);
    expect(yield* countOf({ _tag: "Tool", tool: "slack/send" })).toBe(0);
    expect(yield* countOf({ _tag: "Tool", tool: "slack/send", target: "harbour#crane" })).toBe(1);
    expect(yield* countOf({ _tag: "Set", set: "slack" })).toBe(1);
    expect(yield* countOf({ _tag: "Tools", category: "dangerous" })).toBe(1);
  }),
);

it.effect("asks so too for what is only for the person to say, though nothing is sent", () =>
  Effect.gen(function* () {
    const asked: Array<Ask> = [];
    const decided: Array<string> = [];
    const changes = (isForPerson: boolean, forTurn: ReadonlyArray<Saying> = [], level = "Full access") =>
      makeAccess().pipe(
        Effect.flatMap(({ checkAll }) =>
          checkAll(call, [
            {
              kind: PluginActionKind.make("chat.rule"),
              target: "#pier",
              detail: "",
              of: { tool: "chat-rules/change", category: "write" },
              isForPerson,
            },
          ]),
        ),
        Effect.provide(
          answering({ _tag: "Approved" }, asked, {
            level: levelCalled(level),
            forTurn,
            decide: ({ action }) => Effect.sync(() => void decided.push(action.target)),
          }),
        ),
      );
    yield* changes(false);
    const before = asked.length;
    yield* changes(true);
    yield* changes(true, [allowing({ _tag: "Tool", tool: "chat-rules/change" })]);
    expect(before).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toHaveProperty("letter");
    expect(decided).toEqual([]);
    // Of anything else that is asked, an approver has a say.
    yield* changes(false, [], "Standard");
    expect(decided).toEqual(["#pier"]);
  }),
);

it.effect("asks before anything is put into loft, unless a line names the tool and nobody else has a hand in it", () =>
  Effect.gen(function* () {
    const asked: Array<Ask> = [];
    const decided: Array<string> = [];
    const adding = (around: Parameters<typeof answering>[2]) =>
      makeAccess().pipe(
        Effect.flatMap(({ check }) =>
          check(call, {
            kind: "tool.call",
            target: "loft/add_plugin",
            detail: "The next high water",
            of: { tool: "loft/add_plugin", category: "dangerous" },
            installs: { _tag: "Plugin", name: "Tides", version: "1.0.0", before: null, signer: null },
          }),
        ),
        Effect.provide(
          answering({ _tag: "Approved" }, asked, {
            decide: ({ action }) => Effect.sync(() => void decided.push(action.target)),
            ...around,
          }),
        ),
        Effect.andThen(Effect.sync(() => asked.splice(0))),
      );
    const itself = { _tag: "Tool", tool: "loft/add_plugin" } as const;
    const [onFull] = yield* adding({ level: levelCalled("Full access") });
    expect(onFull).toMatchObject({
      _tag: "Install",
      of: { _tag: "Plugin", name: "Tides" },
      what: "The next high water",
      asked: { steps: [[itself]] },
    });
    expect(yield* adding({ forTurn: [allowing({ _tag: "Set", set: "loft" })] })).toHaveLength(1);
    expect(yield* adding({ forTurn: [allowing(itself)] })).toEqual([]);
    // What somebody else has it do is asked each time, whatever was said before.
    const [forOthers] = yield* adding({ forTurn: [allowing(itself)], programs: ["CI"] });
    expect(forOthers).toMatchObject({ _tag: "Install", asked: { steps: [] } });
    expect(decided).toEqual([]);
  }),
);
