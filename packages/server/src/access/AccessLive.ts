import { askedAnew } from "@loft/database/Moment";
import { refused } from "@loft/engine/Tool";
import type { ToolFailure } from "@loft/engine/Tool";
import { CredentialRef } from "@loft/domain/Credential";
import { ENV, refOf } from "@loft/domain/Equipment";
import { sayingOf } from "@loft/domain/Level";
import {
  addedUp,
  askingForSandboxes,
  chainOf,
  credentialChain,
  isHard,
  isMeantFor,
  keyChain,
  stepsOf,
  strictest,
} from "@loft/domain/Permission";
import type { Chain, Said, Saying, Thing } from "@loft/domain/Permission";
import { heardIn } from "@loft/domain/Policy";
import { asSaid, saidWhereSetUp } from "@loft/domain/ToolWords";
import type { ActionKind } from "@loft/domain/Access";
import type { Change } from "@loft/domain/Change";
import { canBeRemembered, COMMIT, isVague, keyTarget, placeOf } from "@loft/domain/KeyUse";
import type { KeyUse } from "@loft/domain/KeyUse";
import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import { Category } from "@loft/domain/Category";
import { answererOf } from "@loft/domain/Request";
import type { Repeated, Answer, Ask, Risk } from "@loft/domain/Request";
import { unansweredIn } from "@loft/domain/Settings";
import { inLine } from "@loft/domain/setOff";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { KeyLeaves } from "../credentials/KeyLeaves.ts";
import type { KeyLeave } from "../credentials/KeyLeaves.ts";
import { GivenCredentials } from "../credentials/GivenCredentials.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import { Projects } from "../projects/Projects.ts";
import { Access } from "./Access.ts";
import type { KeyWanted, Leave, Intended } from "./Access.ts";
import { makeLateLeaves } from "./lateLeaves.ts";
import { Approving } from "./Approving.ts";
import { makeRecent } from "./recent.ts";
import { Requests } from "./Requests.ts";
import type { Before } from "./Requests.ts";
import { SaidByHand } from "./SaidByHand.ts";
import { CallMark } from "./callMark.ts";
import { Patience } from "./patience.ts";
import { stillOpen, wentOn } from "./unanswered.ts";

const UNASKED: Leave = {};
const IN_SANDBOX: Leave = { inSandbox: true };
const ALLOWED: KeyLeave = { isAllowed: true };

/** After so long a host may have hung up, which `ssh` learns only once it has its answer. Then the agent tries again. */
const HANGS_UP = Duration.seconds(30);
/** How long that next try needs no other leave. */
const LATE_LASTS = Duration.minutes(10);

const LOOK = " Look around with `look` and `read`.";
/** What an agent is told of what nobody has to be asked about, as it may not be. */
const refusal = ({ by }: Pick<Said, "by">, what: string) =>
  `${
    by.kind === "level" ? `The level here (${by.name}) does` : "The person's settings do"
  } not allow this (${what}). Do not try again or another way around it: go on without it, or say in your answer what you could not do.${by.kind === "level" && what.startsWith("command.run") ? LOOK : ""}`;

const refusalFor = (known: Pick<Said, "by">, { kind, target }: Pick<Intended, "kind" | "target">) =>
  refusal(known, `${kind} on ${target}`);

type ApprovalAsk = Extract<Ask, { readonly _tag: "Approval" }>;

interface Meant extends Intended {
  /** Whether it is a look by a tool of Loft's own: what is said of all that reads is not for that, as with `isAnswer`. */
  readonly isOwnLook?: boolean;
}

type Because = NonNullable<NonNullable<ApprovalAsk["asked"]>["because"]>[number];
/** What is known of something without asking anybody. */
interface Known extends Said {
  /** From what is done itself. */
  readonly chain: Chain;
  /** Set where only the levels of other threads have it asked. */
  readonly because?: ReadonlyArray<Because>;
  /** Whether a level has it asked that is none of somebody outside: the person has chosen to be asked then. */
  readonly isOfPersonsLevel: boolean;
}
const categoryIn = (known: ReadonlyArray<Known>) =>
  Category.literals.findLast((one) =>
    known.some(({ chain }) => chain.some((thing) => thing._tag === "Tools" && thing.category === one)),
  );
const asks = ({ word }: Pick<Said, "word">): boolean => word === "ask" || word === "always";
/** Several things that are asked together are allowed together: as they are, or as far as the lines speak that ask. */
const stepsIn = (known: ReadonlyArray<Known>): ReadonlyArray<ReadonlyArray<Thing>> => {
  const [first, ...more] = known;
  return first === undefined || known.some(({ word }) => word === "always")
    ? []
    : more.length === 0
      ? stepsOf(first.chain, first.thing).map((thing) => [thing])
      : Arr.dedupe([known.map(({ chain: [itself] }) => itself), known.map(({ thing }) => thing)].map(Arr.dedupe));
};
/** Who has several things asked, for the card. */
const askedBy = (known: ReadonlyArray<Known>) => ({
  by: Arr.dedupe(known.map(({ by }) => by)),
  lines: Arr.dedupe(known.map(({ thing }) => thing)),
  steps: stepsIn(known),
  ...(known.every(({ because }) => because !== undefined)
    ? { because: Arr.dedupe(known.flatMap(({ because = [] }) => because)) }
    : {}),
});

const isForPerson = ({ isForPerson: isTheirs = false, letter, installs }: Intended): boolean =>
  isTheirs || letter !== undefined || installs !== undefined;
/** For longer it can be allowed only by what names it: anything wider would not count. */
const ofPerson = (asked: ReturnType<typeof askedBy>) => ({
  ...asked,
  steps: asked.steps.filter((step) => step.every(({ _tag }) => _tag === "Tool")),
});

const isLeft = ({ word, by }: Known): boolean => word === "ask" && by.kind !== "level";
/** Who sees a secret has it for good, so that stays a question each time, unless the person makes such a rule themselves. */
const NEVER_OFFERED: ReadonlySet<ActionKind> = new Set(["credential.reveal", "credential.add"]);
/**
 * What of it may be allowed for good later: the thing itself, where a soft word asks that is none of the level. Not what
 * only names a whole kind, nor what is dangerous, unless who offers the tool says so.
 */
const repeatedIn = (intended: Intended, asking: ReadonlyArray<Known>): ReadonlyArray<Repeated> => {
  const { kind, target, called, mayBeUsual = false, signUp } = intended;
  return isForPerson(intended) || intended.isFurther === true || signUp !== undefined || NEVER_OFFERED.has(kind)
    ? []
    : asking
        .filter(
          (known) =>
            isLeft(known) &&
            known.chain.length > 1 &&
            (mayBeUsual || !known.chain.some((thing) => thing._tag === "Tools" && thing.category === "dangerous")),
        )
        .map(({ chain }) => Object.assign({ kind, target, chain }, called === undefined ? {} : { called }));
};

type InstallAsk = Extract<Ask, { readonly _tag: "Install" }>;
/** Of what an approver says, on the card and in a line of the thread. */
const LONGEST_REASON = 200;

/** What may change how far an agent goes, or what the person has said of it. */
const DECIDES: ReadonlySet<Change> = new Set(["threads", "requests", "settings", "zones", "policies", "projects"]);

/** Nobody knows who gets the signature of some uses: then only that very use can be allowed, if even that can be told. */
const stepsOfKey = (known: Known, use: KeyUse) =>
  isVague(use) ? (canBeRemembered(use) ? [[known.chain[0]]] : []) : stepsIn([known]);

const withHardLines = ({ by, lines }: Saying): Saying => ({ by, lines: lines.filter(({ word }) => isHard(word)) });

const declined = (answer: Exclude<Answer, { readonly _tag: "Approved" }>, what: string): string => {
  const said = `${answererOf(answer)} declined this (${what})`;
  if (answer._tag === "Declined" && answer.note !== undefined) {
    return `${said} and says what to do now:\n\n${answer.note}`;
  }
  // It speaks to the person, so an agent must not take "you" for itself.
  const why = answer.approver === undefined ? "" : ` It told the person why: ${inLine(answer.approver.reason)}.`;
  return `${said}.${why} Do not try again or another way around it: go on without it, or ask in your answer what to do instead.`;
};

export const makeAccess = Effect.fn("makeAccess")(function* () {
  const catalog = yield* Catalog;
  const ceilings = yield* Ceilings;
  const given = yield* GivenCredentials;
  const byHand = yield* SaidByHand;
  const approving = yield* Approving;
  const requests = yield* Requests;
  const threads = yield* Threads;
  const projects = yield* Projects;
  const leaves = yield* KeyLeaves;
  const uses = yield* CredentialUses;
  const late = yield* makeLateLeaves(LATE_LASTS);
  const usualPatience = yield* Patience;
  /** What may be done for as long as a call goes on. In the memory of the process: after a restart it is asked again. */
  const lasting = makeRecent();
  const { topics } = yield* Changes;

  /**
   * Asks the person, for as long as there is this to ask: nothing once it would be decided otherwise, such as by another
   * level. The question is gone then, and whoever asked looks again.
   */
  const askWhile = <A>(asking: Effect.Effect<A>, isSame: Effect.Effect<boolean, ToolFailure>) =>
    Effect.raceFirst(
      asking,
      topics.pipe(
        Stream.filter((news) => news.some((one) => DECIDES.has(typeof one === "string" ? one : one.topic))),
        Stream.mapEffect(() => Effect.orElseSucceed(isSame, () => false)),
        Stream.filter((is) => !is),
        Stream.runHead,
        Effect.andThen(Effect.undefined),
      ),
    );

  /** Nothing where the person has settings wait for them. */
  const patienceIn = (threadId: ThreadId) => (risk: Risk) =>
    Effect.gen(function* () {
      const settings = yield* projects.settingsOf(yield* threads.meta(threadId));
      return unansweredIn(settings) === "wait" ? undefined : usualPatience[risk];
    }).pipe(Effect.orDie);

  /**
   * The same where others have a hand in it, as far as the person lets them ask for things. Their level has it asked then,
   * and the leave takes the place of the person's yes to that, and of nothing else.
   */
  const approvedForOthers = (
    { threadId, callId }: { readonly threadId: ThreadId; readonly callId: CallId },
    known: ReadonlyArray<Known>,
    { action, about, doubt }: Pick<ApprovalAsk, "action" | "about" | "doubt">,
    parts: ReadonlyArray<Pick<Intended, "kind" | "target" | "isFurther" | "mayBeForOthers">>,
  ): Before | undefined =>
    known.some(({ word, isOfPersonsLevel }) => word !== "ask" || isOfPersonsLevel) ||
    parts.some(({ isFurther }) => isFurther === true)
      ? undefined
      : Effect.gen(function* () {
          const { projectId } = yield* Effect.orDie(threads.meta(threadId));
          const category = categoryIn(known);
          const what = { threadId, callId, projectId, action, category, about, doubt, parts };
          const decided = yield* approving.decideForOthers(what);
          if (decided === undefined) {
            const { kind, target } = action;
            yield* Effect.logInfo("The approver is not asked: somebody else has a hand in this turn", {
              threadId,
              kind,
              target,
            });
            return undefined;
          }
          const { name, approval, asked } = decided;
          const reason = Excerpt.start(Excerpt.line(approval.reason ?? ""), LONGEST_REASON);
          return approval._tag === "Allow" && asked !== undefined
            ? { _tag: "Answered", answer: { _tag: "Approved", approver: { name, reason, asked } } }
            : {
                _tag: "Unsure",
                risk: (approval._tag === "Ask" ? approval.risk : undefined) ?? "great",
                ...(reason === "" ? {} : { unsure: reason }),
              };
        });

  /** Has the approver look first, where a soft word asks: not one of the level, which the person has chosen to be asked. */
  const approvedBefore = (
    { threadId }: { readonly threadId: ThreadId },
    known: ReadonlyArray<Known>,
    { action, about, doubt }: Pick<ApprovalAsk, "action" | "about" | "doubt">,
  ): Before | undefined => {
    if (known.some(({ word, by }) => word !== "ask" || by.kind === "level")) {
      return undefined;
    }
    const category = categoryIn(known);
    return Effect.gen(function* () {
      const { projectId } = yield* Effect.orDie(threads.meta(threadId));
      const decided = yield* approving.decide({ threadId, projectId, action, category, about, doubt });
      if (decided === undefined) {
        return undefined;
      }
      const { name, approval, by, standing } = decided;
      const reason = Excerpt.start(Excerpt.line(approval.reason ?? ""), LONGEST_REASON);
      const approver = {
        name,
        reason,
        ...(by === undefined ? {} : { by }),
        ...(standing === undefined ? {} : { standing }),
      };
      switch (approval._tag) {
        case "Allow":
          return { _tag: "Answered", answer: { _tag: "Approved", approver } };
        case "Refuse":
          return { _tag: "Answered", answer: { _tag: "Declined", approver } };
        case "Ask":
          return { _tag: "Unsure", risk: approval.risk ?? "great", ...(reason === "" ? {} : { unsure: reason }) };
      }
    });
  };

  /** Where a thread is, and where those are that its work was begun from. Each has a say. */
  const placesOf = Effect.fnUntraced(function* (id: ThreadId) {
    const projectIds = new Set((yield* threads.workFrom(id)).map(({ projectId }) => projectId));
    return yield* Effect.forEach(projectIds, (projectId) =>
      Effect.gen(function* () {
        const { own, parents } = yield* projects.equipped(projectId);
        const at = { projectIds: [...parents, own].map((one) => one.id), zoneId: own.zoneId };
        return { ...at, sayings: yield* projects.saidIn(projectId) };
      }),
    );
  }, Effect.orDie);

  /**
   * All that is said of things where a call is made, and where its work was begun: leave adds up over that, and so do
   * limits. Each level that holds the call is asked by itself, and the strictest word counts. What the person said by hand
   * was for the agent as they had it work, but for what they said for this turn.
   */
  const listen = Effect.fnUntraced(function* (call: { readonly threadId: ThreadId; readonly callId: CallId }) {
    const places = yield* placesOf(call.threadId);
    const toolWords = yield* catalog.toolWords;
    const levels = yield* ceilings.levels(call);
    const isPersonsAlone = (yield* ceilings.of(call)) === undefined;
    const hand = yield* byHand.here(call, places);
    /** `usual` is what a thing is by itself; `like` lets it pass where another action does, unless this has its own rule. */
    const hear = (chain: Chain, usual: ReadonlyArray<Saying> = [], like?: Chain): Known => {
      const atLevel = (level: (typeof levels)[number], of: Chain, withUsual: ReadonlyArray<Saying>) => {
        // Colleague has no line that asks, as that would be nearer than a policy that allows them.
        const hasFreeSandboxes = isPersonsAlone && level.id !== "colleague";
        const all = places.flatMap((place) => {
          const [basics = [], ...policies] = place.sayings;
          const sayings = hasFreeSandboxes ? place.sayings : [basics.map(askingForSandboxes), ...policies];
          const kept = hand.keptAt(place);
          // What the person allowed was for the agent as they alone have it work. What never happens does so for nobody.
          const counts = isPersonsAlone ? kept : kept.map((one) => one.map(withHardLines));
          const nearer = [[sayingOf(level)], ...counts, hand.forTurn];
          return heardIn(of, sayings, { usual: withUsual, nearer }) ?? [];
        });
        return addedUp(all);
      };
      const [itself] = chain;
      const each = levels.flatMap((level) => {
        const asLike = like === undefined ? undefined : atLevel(level, like, []);
        const likeUsual: ReadonlyArray<Saying> =
          asLike?.word === "allow"
            ? [{ by: { kind: "usual", name: "" }, lines: [{ thing: itself, word: "allow" }] }]
            : [];
        const found = atLevel(level, chain, [...usual, ...likeUsual]);
        const said =
          found !== undefined && asLike?.word === "always" && found.word === "ask" && found.by.kind === "basics"
            ? { ...found, word: "always" as const, by: asLike.by }
            : found;
        return said === undefined ? [] : [{ ...said, level }];
      });
      const said = strictest(each);
      const own = strictest(each.filter(({ level }) => level.ofThread === undefined));
      const because =
        said !== undefined && own !== undefined && asks(said) && !asks(own)
          ? each.flatMap((one) =>
              one.level.ofThread === undefined || !asks(one)
                ? []
                : [{ threadId: one.level.ofThread, level: one.level.name }],
            )
          : undefined;
      const isOfPersonsLevel = each.some(
        (one) => asks(one) && one.by.kind === "level" && (one.level === levels[0] || one.level.ofThread !== undefined),
      );
      // What is new and that nobody has a word for is asked.
      return said === undefined
        ? { chain, word: "ask", by: { kind: "basics", name: "" }, thing: itself, isOfPersonsLevel }
        : {
            chain,
            word: said.word,
            by: said.by,
            thing: said.thing,
            isOfPersonsLevel,
            ...(because === undefined ? {} : { because }),
          };
    };
    return {
      isPersonsAlone,
      toolWords,
      hear,
    };
  });
  type Heard = Effect.Success<ReturnType<typeof listen>>;

  /** What counts for an action, and all of it that asks: each part of it has a word of its own, and the strictest counts. */
  const decided = Effect.fnUntraced(function* (
    call: { readonly threadId: ThreadId },
    intended: Meant,
    { hear, isPersonsAlone, toolWords }: Heard,
  ) {
    const {
      kind,
      target,
      of,
      place,
      isAnswer = false,
      isOwnLook = isAnswer,
      isNeverInSandbox,
      installs,
      like,
    } = intended;
    const usual = isAnswer ? "allow" : intended.usual;
    const isAlwaysAsked = intended.isAlwaysAsked === true || (installs !== undefined && !isPersonsAlone);
    const [itself, ...wider] = chainOf({ kind, target }, of === undefined ? undefined : asSaid(toolWords, of));
    const chain: Chain = [itself, ...(isOwnLook ? wider.filter(({ _tag }) => _tag !== "Tools") : wider)];
    const heard = hear(
      chain,
      [
        ...(usual === undefined
          ? []
          : [{ by: { kind: "usual", name: "" }, lines: [{ thing: itself, word: usual }] } as const]),
        ...(of === undefined ? [] : saidWhereSetUp(toolWords, of)),
      ],
      like === undefined ? undefined : chainOf(like),
    );
    const own: Known =
      isNeverInSandbox === true && heard.word === "sandbox"
        ? { ...heard, word: "never" }
        : isAlwaysAsked && heard.word !== "never"
          ? { chain, word: "always", by: heard.by, thing: heard.thing, isOfPersonsLevel: heard.isOfPersonsLevel }
          : heard;
    const beside: ReadonlyArray<Known> = [
      ...(place?.isWholeComputer === true ? [hear([{ _tag: "Own", what: "computers" }])] : []),
      // What is said of an environment is for bringing it in. Where it says never, nothing is done there.
      ...(place === undefined ? [] : [hear([{ _tag: "Equipment", ref: refOf(ENV, target) }])]).filter(
        ({ word }) => word === "never",
      ),
      // Seeing one is more than using it: a soft word about that says nothing of this.
      ...(kind === "credential.reveal" ? [hear(credentialChain(CredentialRef.make(target)))] : []).filter(
        ({ word }) => word !== "allow" && word !== "ask",
      ),
    ];
    const said = strictest([own, ...beside]) ?? own;
    // Whoever has to do with it takes it for the person's word, so a leave has to be meant for this.
    const known: Known =
      said.word === "allow" && (intended.isFurther === true || (isForPerson(intended) && said.thing._tag !== "Tool"))
        ? { chain, word: "ask", by: { kind: "usual", name: "" }, thing: itself, isOfPersonsLevel: false }
        : said;
    const isGiven =
      isPersonsAlone &&
      kind === "credential.use" &&
      known.word === "ask" &&
      known.by.kind !== "level" &&
      [...(yield* given.here(call.threadId))].some((ref) => ref === target);
    return isGiven
      ? { known: { ...known, word: "allow" as const }, asking: [] }
      : { known, asking: !asks(known) ? [] : known === said ? [own, ...beside].filter(asks) : [known] };
  });

  /** What there is to ask of several that are done together, as things are now. */
  const lookAt = Effect.fnUntraced(function* (
    call: { readonly threadId: ThreadId; readonly callId: CallId },
    actions: ReadonlyArray<Meant>,
  ) {
    const heard = yield* listen(call);
    const all = yield* Effect.forEach(actions, (one) => decided(call, one, heard));
    return { isPersonsAlone: heard.isPersonsAlone, all };
  });

  const checkAll = Effect.fn("Access.checkAll")(function* (
    { threadId, callId }: Parameters<Access["Service"]["checkAll"]>[0],
    actions: ReadonlyArray<Meant>,
  ) {
    const call = { threadId, callId };
    for (;;) {
      const seen = yield* lookAt(call, actions);
      const all = seen.all.flatMap((found, index) => {
        const intended = actions[index];
        if (intended === undefined) {
          return [];
        }
        const { during } = intended;
        const lasts = during !== undefined && seen.isPersonsAlone && found.known.word !== "always";
        const kept = lasts ? `${threadId} ${during.callId} ${intended.kind}` : undefined;
        return [
          {
            ...found,
            ...intended,
            about: lasts ? during.about : intended.about,
            kept,
            asking: kept !== undefined && lasting.has(kept) ? [] : found.asking,
          },
        ];
      });
      const denied = all.find(({ known }) => known.word === "never");
      if (denied !== undefined) {
        return yield* refused(refusalFor(denied.known, denied));
      }
      const asked = all.filter(({ asking }) => asking.length > 0);
      const [first] = asked;
      if (first === undefined) {
        return all.some(({ known }) => known.word === "sandbox") ? IN_SANDBOX : UNASKED;
      }
      const whole = asked.filter(({ isPartOf }) => isPartOf !== true);
      const named = whole.length === 0 ? asked : whole;
      const action = {
        kind: first.kind,
        target: named.map(({ target }) => target).join(", "),
        ...(named.some(({ called }) => called !== undefined)
          ? { called: named.map(({ target, called = target }) => called).join(", ") }
          : {}),
        ...(named.some(({ does }) => does === undefined)
          ? {}
          : { does: named.flatMap(({ does }) => does ?? []).join(" and ") }),
        detail: Arr.dedupe(named.map(({ detail }) => detail)).join("\n\n"),
      };
      const what = `${action.kind} on ${action.target}`;
      const doubts = asked.flatMap(({ doubt }) => (doubt === undefined ? [] : [doubt]));
      const abouts = named.flatMap(({ about }) => (about === undefined ? [] : [about]));
      const signUp = actions.find((one) => one.signUp !== undefined)?.signUp;
      const folders = asked.find((one) => one.folders !== undefined)?.folders;
      const letter = asked.find((one) => one.letter !== undefined)?.letter;
      const pictures = asked.flatMap((one) => one.pictures ?? []);
      const isTheirs = asked.some(isForPerson);
      const asking = asked.flatMap((one) => one.asking);
      const repeated = seen.isPersonsAlone ? asked.flatMap((one) => repeatedIn(one, one.asking)) : [];
      const goesBy = yield* approving.goesBy(threadId);
      const by = {
        ...(isTheirs ? ofPerson(askedBy(asking)) : askedBy(asking)),
        ...(asked.some(({ isFurther }) => isFurther === true) ? { steps: [] } : {}),
        ...(repeated.length === 0 ? {} : { repeated }),
        ...(goesBy.length === 0 ? {} : { goesBy }),
      };
      const installs = asked.find((one) => one.installs !== undefined)?.installs;
      const approval: ApprovalAsk = {
        _tag: "Approval",
        action,
        ...(abouts.length === 0 ? {} : { about: abouts.join("\n") }),
        ...(doubts.length === 0 ? {} : { doubt: doubts.join("\n") }),
        ...(signUp === undefined ? {} : { signUp }),
        ...(folders === undefined ? {} : { folders }),
        ...(letter === undefined ? {} : { letter }),
        ...(pictures.length === 0 ? {} : { pictures }),
        asked: by,
      };
      const key = `access:${action.kind}:${action.target}`;
      const isSame = Effect.map(lookAt(call, actions), (now) => Equal.equals(now, seen));
      // What the person says or writes themselves is not hurried, nor how a new login is called.
      const isTheirWord = installs !== undefined || signUp !== undefined || isTheirs;
      const ofCall = isTheirWord ? undefined : yield* yield* CallMark;
      // A yes to typing in a program is for that run of it.
      const runs = asked.flatMap(({ during }) => (during === undefined ? [] : [during.callId]));
      const mark = ofCall === undefined ? undefined : [ofCall, ...runs].join(" ");
      const before = isTheirWord
        ? undefined
        : seen.isPersonsAlone
          ? approvedBefore(call, asking, approval)
          : approvedForOthers(call, asking, approval, asked);
      const again = mark === undefined ? undefined : yield* requests.again({ threadId, callId, ask: approval, mark });
      let answer: Answer | undefined;
      if (again?._tag === "Allowed") {
        answer = again.answer;
      } else if (again?._tag === "Open") {
        const { id } = again.request;
        // Once the person has said something else since, that may be the answer.
        const looked =
          before === undefined
            ? ({ came: undefined } as const)
            : yield* askWhile(
                Effect.map(before, (came) => ({ came })),
                isSame,
              );
        if (looked === undefined) {
          continue;
        }
        const { came } = looked;
        if (came?._tag !== "Answered") {
          return yield* refused(stillOpen(what, again.request, goesBy.length > 0));
        }
        answer = (yield* requests.answerAgain(id, came.answer, callId)) ? came.answer : undefined;
      } else if (mark !== undefined) {
        const isAnother = (yield* requests.openInWork(threadId)).some(
          (one) => one.isLeft && one.action.kind === action.kind && one.action.target === action.target,
        );
        const ask: ApprovalAsk = isAnother ? { ...approval, asked: { ...by, isAnother } } : approval;
        const said = yield* askWhile(
          requests.askForLeave({ threadId, callId, key, ask, mark }, { before, patience: patienceIn(threadId) }),
          isSame,
        );
        if (said?._tag === "Left") {
          return yield* refused(wentOn(what, said.request));
        }
        answer = said;
      } else {
        const ask: ApprovalAsk | InstallAsk =
          installs === undefined ? approval : { _tag: "Install", of: installs, what: action.detail, asked: by };
        answer = yield* askWhile(requests.ask({ threadId, callId, key, ask }, before), isSame);
      }
      if (answer === undefined) {
        continue;
      }
      if (answer._tag === "Approved") {
        for (const { kept } of asked) {
          if (kept !== undefined) {
            lasting.add(kept);
          }
        }
        return {
          keptAs: answer.keptAs,
          folders: answer.folders ?? folders?.folders.map(({ path }) => path),
          letter: answer.letter,
        };
      }
      return yield* refused(declined(answer, what));
    }
  }, askedAnew);

  /** What is known of a use of a key without asking. */
  const judge = Effect.fnUntraced(function* (
    call: Parameters<Access["Service"]["checkKeyUse"]>[0],
    { ref, use }: { readonly ref: CredentialRef; readonly use: KeyUse },
  ) {
    const { isPersonsAlone, hear } = yield* listen(call);
    const known = hear(keyChain(ref, use));
    const isGiven = known.by.kind !== "level" && isPersonsAlone && (yield* given.here(call.threadId)).has(ref);
    const word =
      known.word === "ask" && isGiven
        ? "allow"
        : known.word === "allow" && !isGiven && !isMeantFor(use, known)
          ? "ask"
          : known.word;
    // A key asks by itself too, whatever the level.
    const { chain, by, thing, isOfPersonsLevel } = known;
    return { chain, by, thing, isOfPersonsLevel, word, isPersonsAlone };
  }, askedAnew);

  const checkKeyUse = Effect.fn("Access.checkKeyUse")(function* (
    { threadId, callId }: Parameters<Access["Service"]["checkKeyUse"]>[0],
    { command, isAgreed = false, ...key }: KeyWanted,
  ) {
    const { ref, use, at } = key;
    const what = keyTarget(ref, use);
    const action = { kind: "credential.use", target: what, detail: command } as const;
    const place = `${threadId} ${what}`;
    const allowed = Effect.as(
      uses.record(ref, {
        ...(use._tag === "Filling" ? { by: "page", at: use.site } : { by: "command", at: `${at}, ${placeOf(use)}` }),
        threadId,
      }),
      ALLOWED,
    );
    const judged = judge({ threadId, callId }, { ref, use });
    /** What the person says, or what is known without them. */
    const said = Effect.gen(function* () {
      for (;;) {
        const seen = yield* judged;
        if (seen.word === "never") {
          return { _tag: "Refused", why: refusal(seen, what) } as const;
        }
        // Only a host hangs up meanwhile. What else asks waits here, so an answer is never too late for it.
        const mayBeLate = seen.isPersonsAlone && seen.word !== "always" && use._tag === "SignIn";
        const isSaid = isAgreed && seen.isPersonsAlone && seen.word === "ask";
        if (seen.word === "allow" || isSaid || (mayBeLate && (yield* late.take(place)))) {
          return { _tag: "Left" } as const;
        }
        const steps = stepsOfKey(seen, use);
        const ask: ApprovalAsk = {
          _tag: "Approval",
          action,
          key: { ref, use, at },
          asked: {
            ...askedBy([seen]),
            steps,
            ...(seen.isPersonsAlone && isLeft(seen) && !isVague(use)
              ? { repeated: [{ kind: action.kind, target: what, chain: seen.chain }] }
              : {}),
          },
        };
        const answer = yield* askWhile(
          requests.ask(
            { threadId, callId, key: `key:${what}`, ask },
            isVague(use) || !seen.isPersonsAlone ? undefined : approvedBefore({ threadId }, [seen], ask),
          ),
          Effect.map(judged, (now) => Equal.equals(now, seen)),
        );
        if (answer !== undefined) {
          return { _tag: "Answered", answer, mayBeLate } as const;
        }
      }
    });
    const [waited, known] = yield* Effect.timed(said);
    if (known._tag === "Refused") {
      return { isAllowed: false, why: known.why } satisfies KeyLeave;
    }
    if (known._tag === "Left") {
      return yield* allowed;
    }
    const { answer, mayBeLate } = known;
    if (answer._tag === "Approved") {
      if (mayBeLate && Duration.isGreaterThan(waited, HANGS_UP)) {
        yield* late.keep(place);
      }
      return yield* allowed;
    }
    return { isAllowed: false, why: declined(answer, what) } satisfies KeyLeave;
  });
  yield* leaves.decideBy(({ threadId, callId, ...wanted }) => checkKeyUse({ threadId, callId }, wanted));

  return Access.of({
    commitsWith: Effect.fn("Access.commitsWith")(function* (call, ref) {
      const { word } = yield* judge(call, { ref, use: COMMIT });
      return word;
    }),
    checkKeyUse,
    isDenied: (call, wanted) => Effect.map(judge(call, wanted), ({ word }) => word === "never"),
    checkKey: Effect.fn("Access.checkKey")(function* (threadId, ref) {
      const said = addedUp(
        (yield* placesOf(threadId)).flatMap(({ sayings }) => heardIn(credentialChain(ref), sayings) ?? []),
      );
      return said?.word === "never" ? yield* refused(refusal(said, `credential.use on ${ref}`)) : undefined;
    }, askedAnew),
    check: (call, action) => checkAll(call, [action]),
    refusalOf: Effect.fn("Access.refusalOf")(function* (call, action) {
      const { all } = yield* lookAt(call, [action]);
      const denied = all.find(({ known }) => known.word === "never");
      return denied === undefined ? undefined : refusalFor(denied.known, action);
    }, askedAnew),
    checkLook: (call, { name, detail }) =>
      checkAll(call, [
        {
          kind: "tool.call",
          target: `loft/${name}`,
          detail,
          of: { tool: `loft/${name}`, category: "read" },
          usual: "allow",
          isOwnLook: true,
        },
      ]),
    checkAll,
  });
});

export const AccessLive = Layer.effect(Access, makeAccess());
