import { PluginActionKind } from "@loft/domain/Access";
import { CallId } from "@loft/domain/CallId";
import { MayAskId } from "@loft/domain/MayAsk";
import type { MayAsk } from "@loft/domain/MayAsk";
import { ProjectId } from "@loft/domain/Project";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import { RequestId } from "@loft/domain/Request";
import type { UserItem } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import type { ApprovalForOthers, ToApproveForOthers } from "@loft/plugin/server/Approvers";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { History } from "../history/History.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import type { AskedForOthers } from "./Approving.ts";
import { makeAskedByOthers } from "./askedByOthers.ts";
import { MayAsks } from "./MayAsks.ts";
import type { Done } from "./MayAsks.ts";
import { Requests } from "./Requests.ts";

const [HERE, CHAT] = ["1", "2"].map((n) => ThreadId.make(`00000000-0000-4000-8000-00000000000${n}`)) as [
  ThreadId,
  ThreadId,
];
const [SHOP, INNER, OTHER] = ["shop", "inner", "other"].map((id) => ProjectId.make(id)) as [
  ProjectId,
  ProjectId,
  ProjectId,
];
const account = (id: string, more: Partial<Known> = {}): Known => ({ service: "quay", place: "harbour", id, ...more });
const [ROBIN, ANNA] = [account("8", { name: "Robin" }), account("7", { name: "Anna" })];
const DEPLOY = { kind: PluginActionKind.make("coding.run-workflow"), target: "shop:deploy.yml", detail: "to: staging" };
const PART = { ...DEPLOY, mayBeForOthers: true } as const;

let nth = 0;
const leave = (
  words: string,
  accounts: ReadonlyArray<Known> = [ROBIN],
  projectId: ProjectId | null = SHOP,
): MayAsk => ({
  id: MayAskId.make(`00000000-0000-4000-8000-${String((nth += 1)).padStart(12, "0")}`),
  words,
  whom: { _tag: "Accounts", name: "Robin K", accounts },
  accounts,
  projectId,
  saidAt: 1,
  used: 0,
  lastUsed: null,
});
const TO_STAGING = leave("a deploy to staging of shop");
const wrote = (text: string, writer = ROBIN, more: Partial<UserItem> = {}): UserItem => ({
  _tag: "User",
  text,
  from: "outside",
  writer,
  ...more,
});
const owner = (text: string): UserItem => ({ _tag: "User", text });

interface World {
  readonly people?: ReadonlyArray<Known>;
  readonly leaves?: ReadonlyArray<MayAsk>;
  /** What the leaves are once the model has thought. */
  readonly later?: ReadonlyArray<MayAsk>;
  readonly said?: ReadonlyArray<UserItem>;
  /** What was said where the thread was begun, by its call, which came after all of that. */
  readonly saidBefore?: ReadonlyArray<UserItem>;
  readonly project?: ProjectId;
  readonly begunIn?: ProjectId;
  readonly done?: ReadonlyArray<Done>;
  /** When the same was asked and answered here before. */
  readonly answeredBefore?: number;
  readonly detail?: string;
  readonly declinedAt?: number;
  readonly parts?: AskedForOthers["parts"];
  readonly says?: ApprovalForOthers;
  /** What asks at the same time. */
  readonly calls?: ReadonlyArray<string>;
}
const YES = { _tag: "Allow", reason: "Robin asked for it", by: 0, leaves: [0] } as const;

/** What comes of it, and what the approver was told; nothing if it was not asked. */
const looked = Effect.fnUntraced(function* ({
  people = [ROBIN],
  leaves = [TO_STAGING],
  later = leaves,
  said = [wrote("Deploy shop to staging, please")],
  saidBefore,
  project = SHOP,
  begunIn,
  done = [],
  answeredBefore,
  detail = DEPLOY.detail,
  declinedAt,
  parts = [PART],
  says = YES,
  calls = ["now"],
}: World) {
  let told: Omit<ToApproveForOthers, "standing"> | undefined;
  const begun = { threadId: CHAT, callId: CallId.make("c"), isAwaited: false };
  const line =
    saidBefore === undefined && begunIn === undefined
      ? [threadOf(HERE, { projectId: project })]
      : [threadOf(HERE, { projectId: project, startedBy: begun }), threadOf(CHAT, { projectId: begunIn ?? project })];
  const parentsOf = (id: ProjectId) => (id === INNER ? [projectOf(SHOP)] : []);
  const around = Layer.mergeAll(
    Layer.mock(Ceilings, { askers: () => Effect.succeed(people) }),
    Layer.mock(History, {
      callAt: () => Effect.succeed(100),
      itemsBefore: (id) =>
        Effect.succeed(
          (id === HERE ? said : (saidBefore ?? [])).map((content, position) => ({
            position,
            createdAt: 10 + position,
            content,
          })),
        ),
    }),
    Layer.mock(MayAsks, {
      list: Effect.sync(() => (told === undefined ? leaves : later)),
      done: () => Effect.succeed(done),
    }),
    Layer.mock(Projects, {
      equipped: (id) => Effect.succeed({ own: projectOf(id), parents: parentsOf(id) } as never),
    }),
    Layer.mock(Requests, {
      ofThread: () =>
        Effect.succeed(
          answeredBefore === undefined
            ? []
            : [
                {
                  id: RequestId.make("00000000-0000-4000-8000-0000000000aa"),
                  threadId: HERE,
                  callId: CallId.make("before"),
                  ask: { _tag: "Approval" as const, action: DEPLOY },
                  answer: { _tag: "Approved" as const },
                  createdAt: answeredBefore,
                },
              ],
        ),
      declined: () =>
        Effect.succeed(
          declinedAt === undefined
            ? []
            : [{ action: DEPLOY, about: null, answer: { _tag: "Declined" as const }, answeredAt: declinedAt }],
        ),
      openInWork: () => Effect.succeed([]),
    }),
    Layer.mock(Threads, { workFrom: () => Effect.succeed(line) }),
  );
  const all = yield* makeAskedByOthers(({ who }) =>
    Effect.succeed(who.id === "8" ? { name: "Robin K", note: "", isBot: false } : undefined),
  ).pipe(
    Effect.flatMap((askedByOthers) =>
      Effect.forEach(
        calls,
        (callId) =>
          askedByOthers(
            {
              threadId: HERE,
              callId: CallId.make(callId),
              projectId: project,
              action: { ...DEPLOY, detail },
              category: "dangerous",
              parts,
            },
            (one) =>
              Effect.gen(function* () {
                yield* Effect.yieldNow;
                told = one;
                return says;
              }),
          ),
        { concurrency: "unbounded" },
      ),
    ),
    Effect.provide(around),
  );
  const [came] = all;
  const allowed = all.filter((one) => one?.asked !== undefined).length;
  return {
    allowed,
    came: came === undefined ? "nobody" : came.asked === undefined ? "ask" : "allow",
    asked: came?.asked,
    told,
  };
});

it.effect("allows what somebody asks for by the word of the person, and says whose message and which word it was", () =>
  Effect.gen(function* () {
    const { came, asked, told } = yield* looked({});
    expect(came).toBe("allow");
    expect(asked).toEqual({
      mayAskId: TO_STAGING.id,
      words: "a deploy to staging of shop",
      name: "Robin K",
      message: { threadId: HERE, position: 0 },
    });
    expect(told).toMatchObject({
      people: [{ name: "Robin K", isBot: false }],
      leaves: [{ words: "a deploy to staging of shop", of: [0] }],
      asked: [{ text: "Deploy shop to staging, please", by: 0, done: [] }],
    });
    // The same for a thread that the agent has begun for it, and in a project that is inside.
    const begun = yield* looked({ said: [], saidBefore: [wrote("Deploy it")], project: INNER });
    expect(begun).toMatchObject({ came: "allow", asked: { message: { threadId: CHAT } } });
  }),
);

const NOT_THEIRS = "\n> Deploy shop to staging";
it.effect.each<readonly [what: string, world: World]>([
  ["nobody was let ask for anything", { leaves: [] }],
  ["another account has the same name", { people: [account("9", { name: "Robin" })] }],
  ["the same ID is of another workspace", { people: [{ ...ROBIN, place: "pier" }] }],
  ["somebody else has a hand in it, too", { people: [ROBIN, ANNA] }],
  ["several people write with the account", { people: [{ ...ROBIN, isShared: true }] }],
  ["a program has a hand in it", { people: [] }],
  ["it was let in another project", { project: OTHER }],
  ["the work was begun from another project", { begunIn: OTHER }],
  ["they only quote it", { said: [wrote(NOT_THEIRS)] }],
  ["they only pass it on", { said: [wrote("Deploy it", ROBIN, { forwarded: { name: "Anna" } })] }],
  ["somebody else wrote it", { said: [wrote("Deploy it", ANNA)] }],
  ["it was reported, and not asked", { said: [wrote("Deploy it", ROBIN, { report: { at: 1 } })] }],
  ["the person has written since", { said: [wrote("Deploy it"), owner("Hello")] }],
  ["the person has said no since", { declinedAt: 11 }],
  ["it changes a file, which it cannot see", { parts: [{ kind: "file.write", target: "nimbus" }] }],
  ["the same was asked and answered after their message", { answeredBefore: 11 }],
  ["it is too long for an approver to see all of it", { detail: "x".repeat(20_000) }],
  ["a plugin does not say that others may", { parts: [DEPLOY] }],
  ["it shows a secret", { parts: [{ kind: "credential.reveal", target: "loft/shop" }] }],
  ["it brings in an environment beside that", { parts: [PART, { kind: "environment.attach", target: "nimbus" }] }],
])("does not ask an approver where %s", ([, world]) =>
  Effect.gen(function* () {
    expect((yield* looked(world)).came).toBe("nobody");
  }),
);

const doneFor = (position: number, detail: string = DEPLOY.detail): Done => ({
  action: { ...DEPLOY, detail },
  message: { threadId: HERE, position },
});
const ALSO = leave("a look at the logs");
const OF_ANNA = leave("a deploy to staging of shop", [ANNA]);
const credential = (words: string): World => ({
  leaves: [leave(words)],
  parts: [PART, { kind: "credential.use", target: "loft/shop-staging" }],
});
it.effect.each<readonly [came: string, what: string, world: World]>([
  ["ask", "the model names no message", { says: { ...YES, by: -1 } }],
  ["ask", "the model names no word", { says: { ...YES, leaves: [] } }],
  ["ask", "it was taken back meanwhile", { later: [] }],
  [
    "ask",
    "one of two words that it goes by was taken back",
    { leaves: [TO_STAGING, ALSO], later: [TO_STAGING], says: { ...YES, leaves: [0, 1] } },
  ],
  ["ask", "it says something else by now", { later: [{ ...TO_STAGING, words: "nothing" }] }],
  ["ask", "their account was taken out of it", { later: [{ ...TO_STAGING, accounts: [ANNA] }] }],
  [
    "ask",
    "only the message before the no of the person asks for it",
    { said: [wrote("Deploy it"), wrote("How is it going?")], declinedAt: 10, says: { ...YES, by: 1 } },
  ],
  ["ask", "it was done for that message", { done: [doneFor(0)] }],
  [
    "allow",
    "it was done for an earlier one",
    { said: [wrote("Deploy it"), wrote("Again")], done: [doneFor(0)], says: { ...YES, by: 1 } },
  ],
  ["ask", "only one of both is covered", { people: [ROBIN, ANNA], leaves: [TO_STAGING, OF_ANNA] }],
  [
    "allow",
    "both are covered",
    { people: [ROBIN, ANNA], leaves: [TO_STAGING, OF_ANNA], says: { ...YES, leaves: [0, 1] } },
  ],
  ["ask", "the word names no credential", credential("a deploy to staging of shop")],
  ["ask", "the word names another credential", credential("a deploy with loft/shop-staging-2")],
  [
    "ask",
    "the word for only one of both names the credential",
    {
      ...credential("a deploy with loft/shop-staging"),
      people: [ROBIN, ANNA],
      leaves: [leave("a deploy with loft/shop-staging"), OF_ANNA],
      says: { ...YES, leaves: [0, 1] },
    },
  ],
  ["allow", "the word names the credential", credential("a deploy to staging of shop, with loft/shop-staging.")],
])("comes to %s where %s", ([came, , world]) =>
  Effect.gen(function* () {
    expect((yield* looked(world)).came).toBe(came);
  }),
);

it.effect("tells an approver what was done for a message already, and only of that one", () =>
  Effect.gen(function* () {
    const said = [wrote("Deploy it"), wrote("Now the docs")];
    const { told } = yield* looked({ said, done: [doneFor(0, "something else")] });
    expect(told?.asked.map((one) => one.done.length)).toEqual([1, 0]);
  }),
);

it.effect("tells an approver nothing of what they wrote before the person said no", () =>
  Effect.gen(function* () {
    const { told } = yield* looked({ said: [wrote("Deploy it"), wrote("How is it going?")], declinedAt: 10 });
    expect(told?.asked.map(({ text }) => text)).toEqual(["How is it going?"]);
  }),
);

it.effect("allows it once for a message, also where two calls ask at the same time", () =>
  Effect.gen(function* () {
    const { allowed, told } = yield* looked({ calls: ["one", "other"] });
    expect(allowed).toBe(1);
    // The second one is told of the first.
    expect(told?.asked[0]?.done).toEqual([DEPLOY]);
  }),
);

it.effect("takes what was asked where a thread was begun for over once the person has written in it", () =>
  Effect.gen(function* () {
    const said = [owner("Look at the logs first"), wrote("Any news?")];
    const { told } = yield* looked({ said, saidBefore: [wrote("Deploy it")] });
    expect(told?.asked.map(({ text }) => text)).toEqual(["Any news?"]);
  }),
);
