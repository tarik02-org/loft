import type { PluginAction } from "@loft/domain/Access";
import { showHidden } from "@loft/domain/hiddenText";
import type { Project } from "@loft/domain/Project";
import { byId, insideOf, lineTo } from "@loft/domain/projectTree";
import { isAwaited } from "@loft/domain/Request";
import type { Answer, Request } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadCard } from "@loft/domain/ThreadCard";
import { costOf } from "@loft/domain/usageWords";
import { addSpent } from "@loft/domain/Usage";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import type { CardFact } from "@loft/plugin/client/CardFacts";
import { ask } from "@loft/plugin/host/ask";
import * as Elapsed from "@loft/utils/Elapsed";
import { useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { attachedIn, environmentIn } from "#/equipment/environments.ts";
import type { KnownEnvironment } from "#/equipment/environments.ts";
import { withWords, wordsOf } from "#/equipment/ofThread.ts";
import { usePluginActions } from "#/plugins/plugins.ts";
import { awaitsWords, MARK_WORDS } from "#/projects/markWords.ts";
import { byPress, markOfThread, pathOf, standingOf } from "#/projects/threadList.ts";
import type { Mark } from "#/projects/threadList.ts";
import { useTitleOf } from "#/queries/broughtThreads.ts";
import { toldBy } from "#/queries/followChanges.ts";
import {
  useComputers,
  useEnvironments,
  useGroups,
  useMachines,
  useProjects,
  useRequests,
  useThreads,
  useWaits,
  useZones,
} from "#/queries/lists.ts";
import { asked as titleOf } from "#/requests/requests.ts";
import { callLabel } from "#/timeline/toolLabels.ts";

/** How often the card of a thread at work asks, in milliseconds, while somebody looks at it. */
const EACH_STEP = 2000;

/** What the card needs beside what lists say, in one request. It is kept for a moment, for who goes up and down a list. */
export const useThreadCard = (threadId: Thread.ThreadId | undefined, isWorking = false) =>
  useQuery({
    ...toldBy([...KEYS.threadCard, threadId]),
    queryFn: () => (threadId === undefined ? null : ask(loft["threads.card"]({ threadId }))),
    enabled: threadId !== undefined,
    gcTime: 60_000,
    // Nobody tells of a step of its agent, as lists do not show it.
    refetchInterval: isWorking ? EACH_STEP : false,
  }).data ?? undefined;

/** The longest that is shown whole. Of what is longer nobody is to allow anything here. */
const LONGEST_DETAIL = 280;
const MOST_LINES = 6;
const MOST_CHOICES = 4;

/** What a person can answer right in the card. Everything else is answered in the thread. */
export type Answerable =
  | { readonly _tag: "Approval"; readonly detail: string | undefined; readonly about: string | undefined }
  | { readonly _tag: "Choice"; readonly choices: ReadonlyArray<{ readonly label: string; readonly answer: Answer }> };

/**
 * How a request can be answered in the card, whose person sees no more of it than that: so only where that is all there
 * is to see, and nothing would be said by it that is not written there.
 */
export function answerableIn({ ask: of, programs }: Pick<Request, "ask" | "programs">): Answerable | undefined {
  if (of._tag === "Questions") {
    const [question, ...others] = of.questions;
    return question === undefined ||
      others.length > 0 ||
      question.question.length > LONGEST_DETAIL ||
      question.several ||
      question.choices.length === 0 ||
      question.choices.length > MOST_CHOICES ||
      question.choices.some(({ means }) => means !== undefined)
      ? undefined
      : {
          _tag: "Choice",
          choices: question.choices.map(({ label }) => ({
            label,
            answer: { _tag: "Said", said: [{ chosen: [label] }] },
          })),
        };
  }
  if (of._tag !== "Approval" || programs !== undefined) {
    return undefined;
  }
  const { action, about, key, signUp, folders, letter, doubt, asked } = of;
  const isMore =
    key !== undefined ||
    signUp !== undefined ||
    folders !== undefined ||
    letter !== undefined ||
    doubt !== undefined ||
    asked?.unsure !== undefined ||
    asked?.goesBy !== undefined;
  const all = `${about ?? ""}\n${action.detail}`;
  // A sign that nobody sees is spelled out in the thread.
  const isWhole =
    all.length <= LONGEST_DETAIL && action.detail.split("\n").length <= MOST_LINES && showHidden(all) === all;
  return isMore || !isWhole
    ? undefined
    : { _tag: "Approval", detail: action.detail === "" ? undefined : action.detail, about };
}

/** What a person would do or want to know now. */
export type Next =
  | { readonly _tag: "Asked"; readonly request: Request; readonly answerable: Answerable | undefined }
  /** A command waits for what the person types. */
  | { readonly _tag: "Typing" }
  | { readonly _tag: "Failed"; readonly why: string | undefined }
  | {
      readonly _tag: "Works";
      /** What it has called last, the last one last. Nothing until that is known: what is there may be from before it began. */
      readonly steps:
        | ReadonlyArray<{ readonly id: string; readonly label: string; readonly isDone: boolean }>
        | undefined;
    }
  /** `undefined` until it is known, and `null` where its agent has said nothing yet. */
  | {
      readonly _tag: "Said";
      readonly text: string | null | undefined;
      /** Some of it is for a chat. */
      readonly isSentOut: boolean;
    };

type State = "asks" | "awaits" | "failed" | "needsYou" | "rests" | "works";
const STATES: Readonly<Record<Mark, State>> = {
  needsYou: "needsYou",
  asks: "asks",
  failed: "failed",
  failedRunning: "failed",
  hasFailed: "failed",
  running: "works",
  awaits: "awaits",
  unread: "rests",
};

interface CardAsked {
  readonly thread: Thread.Thread;
  readonly mark: Mark | undefined;
  /** Whether a subagent below it is still running. */
  readonly worksBelow?: boolean;
  /** The open ones of the thread and of its subagents. */
  readonly requests: ReadonlyArray<Request>;
  readonly awaited: ReadonlyArray<WaitsFor>;
  readonly card: ThreadCard | undefined;
  readonly actions: ReadonlyArray<PluginAction>;
  readonly now: number;
}
interface Says {
  readonly state: State;
  /** In a sentence; nothing where there is nothing to say. */
  readonly says: string | undefined;
  readonly next: Next;
}

const stepIn = ({ call, isDone }: ThreadCard["calls"][number]) => ({
  id: call.callId,
  label: callLabel({ call, status: isDone ? "done" : "running" }),
  isDone,
});

const stepsIn = (card: ThreadCard | undefined) =>
  card === undefined || card.worksSince === null ? undefined : card.calls.map(stepIn);

/** How long it works. With what is in the steps. */
function worksWords(card: ThreadCard | undefined, now: number): string {
  const time = Elapsed.since(card?.worksSince ?? now, now);
  return time === "now" ? MARK_WORDS.running : `Working for ${time}`;
}

/** What the card says of a thread, first with what the lists know, and then with the rest. */
export function cardIn({ thread, mark, worksBelow = false, requests, awaited, card, actions, now }: CardAsked): Says {
  const state = mark === undefined ? "rests" : STATES[mark];
  const said: Next = {
    _tag: "Said",
    text: card === undefined ? undefined : (card.said?.text ?? null),
    isSentOut: card?.said?.isSentOut === true,
  };
  const request = requests.find(isAwaited) ?? requests[0];
  switch (state) {
    case "needsYou":
    case "asks":
      return request === undefined
        ? { state, says: "A command is waiting for your input", next: { _tag: "Typing" } }
        : {
            state,
            says: titleOf(request.ask, actions),
            next: { _tag: "Asked", request, answerable: answerableIn(request) },
          };
    case "failed":
      return {
        state,
        says: mark === "failedRunning" || worksBelow ? MARK_WORDS.failedRunning : MARK_WORDS.failed,
        // One that was asked for may have said something since.
        next: { _tag: "Failed", why: card?.said?.isError === true ? card.said.text : undefined },
      };
    case "works":
      return thread.state === "running"
        ? { state, says: worksWords(card, now), next: { _tag: "Works", steps: stepsIn(card) } }
        : { state, says: "Its subagents are working", next: said };
    case "awaits":
      return { state, says: awaitsWords(awaited, now), next: said };
    case "rests":
      return { state, says: thread.unread ? MARK_WORDS.unread : undefined, next: said };
  }
}

/** Facts that stand together. Nothing as long as they are not known, but how many there may be. */
export interface FactGroup {
  readonly order: number;
  readonly ids: ReadonlyArray<string>;
  readonly facts: ReadonlyArray<CardFact> | undefined;
}

export const environmentFacts = (environments: ReadonlyArray<KnownEnvironment>): FactGroup => ({
  order: 200,
  ids: [],
  facts: environments.map(({ name, canBeAsked, isTurnedOff, computer }) => ({
    id: "environment",
    sign: canBeAsked ? "environment" : "unplugged",
    text: name,
    ...(canBeAsked
      ? {}
      : isTurnedOff
        ? { end: "Turned off", tone: "warning" as const }
        : // One that Loft made wakes by itself as somebody needs it.
          computer === undefined
          ? { end: "Asleep" }
          : { end: "Away", tone: "warning" as const }),
  })),
});

/** From here on the context is nearly full. */
const TIGHT = 0.8;
const contextFact = ({ context, window, compactsAt }: ThreadCard["usage"]): ReadonlyArray<CardFact> => {
  const most = compactsAt ?? window;
  if (context === null || most === null) {
    return [];
  }
  const end = `${Math.round((context / most) * 100)}% full`;
  const isTight = context > most * TIGHT;
  return [
    {
      id: "context",
      sign: "context",
      text: "Context",
      end,
      short: end,
      ...(isTight ? { tone: "warning" as const } : {}),
    },
  ];
};
const costFact = ({ total, subagents }: ThreadCard["usage"]): ReadonlyArray<CardFact> => {
  const all = addSpent(total, subagents);
  return all.cost === null ? [] : [{ id: "cost", sign: "cost", text: "Cost", end: costOf(all), short: costOf(all) }];
};

interface FactsOfThread {
  /** The names of the projects that it is in, from the top; none for one by itself. */
  readonly within: ReadonlyArray<string>;
  /** The thread whose agent has started it. */
  readonly starter: string | undefined;
  /** What it works for, if it is a subagent. */
  readonly parent: string | undefined;
  readonly environments: ReadonlyArray<KnownEnvironment>;
  readonly subagents: ReadonlyArray<Pick<Thread.Thread, "state">>;
  readonly card: ThreadCard | undefined;
}

/** What Loft itself knows of a thread. */
export function ownFacts({
  within,
  starter,
  parent,
  environments,
  subagents,
  card,
}: FactsOfThread): ReadonlyArray<FactGroup> {
  const busy = subagents.filter(({ state }) => state === "running").length;
  return [
    {
      order: 100,
      ids: [],
      facts: [
        ...(parent === undefined
          ? []
          : [{ id: "parent", sign: "subagents", text: `Subagent of ${parent}` } satisfies CardFact]),
        ...(within.length === 0
          ? []
          : [{ id: "project", sign: "project", text: `In ${pathOf(within)}` } satisfies CardFact]),
        ...(starter === undefined
          ? []
          : [{ id: "starter", sign: "subagents", text: `Started by ${starter}` } satisfies CardFact]),
      ],
    },
    environmentFacts(environments),
    {
      order: 500,
      ids: [],
      facts:
        busy === 0
          ? []
          : [{ id: "subagents", sign: "subagents", text: `${busy} of ${subagents.length} subagents at work` }],
    },
    { order: 600, ids: ["context"], facts: card && contextFact(card.usage) },
    { order: 700, ids: ["cost"], facts: card && costFact(card.usage) },
  ];
}

/** Which facts count in each state, the first ones first. */
const COUNTS: Readonly<Record<State | "project", ReadonlyArray<string>>> = {
  needsYou: ["pull", "branch", "changes", "cost"],
  asks: ["branch", "changes", "context"],
  works: ["environment", "changes", "context"],
  failed: ["environment", "branch", "changes"],
  awaits: ["pull", "changes", "context"],
  rests: ["changes", "pull", "cost"],
  project: ["pull", "changes", "branch", "environment"],
};
const MOST_COUNTING = 3;

/** The few that count now. Where the context is nearly full, that always does. */
export function countingIn(state: State | "project", groups: ReadonlyArray<FactGroup>): ReadonlyArray<CardFact> {
  const all = groups.flatMap(({ facts }) => facts ?? []);
  const first = (id: string) => all.filter((fact) => fact.id === id).slice(0, 1);
  const context = first("context");
  const isTight = context.some(({ tone }) => tone === "warning");
  // Where a thread has none of them, such as without a repository, there is still something to say.
  const wanted = [...new Set([...COUNTS[state], "environment", "context"])].flatMap(first).slice(0, MOST_COUNTING);
  return !isTight || wanted.some(({ id }) => id === "context")
    ? wanted
    : [...wanted.slice(0, MOST_COUNTING - 1), ...context];
}

/** All who work for a thread, and for them. */
const below = (subagents: ReadonlyArray<Thread.Thread>, id: Thread.ThreadId): ReadonlyArray<Thread.Thread> =>
  subagents
    .filter(({ parent }) => parent?.threadId === id)
    .flatMap((thread) => [thread].concat(below(subagents, thread.id)));

/** The environments of a thread, or of a project, as far as they are known. */
function useEnvironmentsIn(project: Project | undefined, thread: Thread.Thread | undefined) {
  const environments = useEnvironments();
  const lists = { environments, machines: useMachines(), computers: useComputers() };
  const threads = useThreads();
  const projects = useProjects();
  if (project === undefined) {
    return [];
  }
  const { environmentIds } =
    thread === undefined
      ? project
      : withWords(project, wordsOf(thread, { threads, projects, environments }), environments);
  return attachedIn(environments, environmentIds).map(({ id }) => environmentIn(lists, id));
}
const awakeIn = (environments: ReadonlyArray<KnownEnvironment>) =>
  environments.filter(({ canBeAsked }) => canBeAsked).map(({ id }) => id);

/** All that the card of a thread says, but for what plugins know. `isOpen` is whether the person looks at it anyway. */
export function useCardOfThread(
  thread: Thread.Thread,
  { now, isOpen }: { readonly now: number; readonly isOpen: boolean },
) {
  const threads = useThreads();
  const projects = useProjects();
  const requests = useRequests();
  const waits = useWaits();
  const actions = usePluginActions();
  const groups = useGroups();
  const card = useThreadCard(thread.id, thread.state === "running");
  const project = projects.find(({ id }) => id === thread.projectId);
  const environments = useEnvironmentsIn(project, thread);
  const standing = standingOf(threads, requests, waits);
  const own = markOfThread(standing, thread, isOpen);
  const subagents = below(standing.subagents, thread.id);
  const worksBelow = subagents.some(({ state }) => state === "running");
  // A subagent that needs the person holds up the thread that it works for.
  const asking = [thread, ...subagents].find(({ id }) => standing.waiting.includes(id));
  const mark = asking === undefined ? own : "needsYou";
  const about = asking ?? thread;
  return {
    ...cardIn({
      thread,
      mark,
      worksBelow,
      requests: requests.filter(({ threadId }) => threadId === about.id),
      awaited: standing.awaited[thread.id] ?? [],
      card,
      actions,
      now,
    }),
    mark,
    worksBelow,
    awaited: standing.awaited[thread.id] ?? [],
    /** Where the person sees all of it: a subagent that asks has a page of its own. */
    leadsTo: about.id,
    isKnown: card !== undefined,
    project,
    awake: awakeIn(environments),
    facts: ownFacts({
      within:
        project === undefined
          ? []
          : lineTo(byId(projects), project.id)
              .filter((one) => groups.includes(one))
              .map(({ name }) => name),
      starter: useTitleOf(thread.startedBy?.threadId),
      parent: useTitleOf(thread.parent?.threadId),
      environments,
      subagents,
      card,
    }),
  };
}

const MOST_SHOWN = 4;

/** What the card of a project says, but for what plugins know. */
export function useCardOfProject(project: Project) {
  const threads = useThreads();
  const projects = useProjects();
  const zones = useZones();
  const requests = useRequests();
  const waits = useWaits();
  const environments = useEnvironmentsIn(project, undefined);
  const standing = standingOf(threads, requests, waits);
  const within = new Set([project.id, ...insideOf(projects, project.id).map(({ id }) => id)]);
  const all = threads
    .filter(({ projectId, parent, closedAt }) => within.has(projectId) && parent === null && closedAt === null)
    .map((thread) => {
      const helpers = below(standing.subagents, thread.id);
      return {
        thread,
        mark: helpers.some(({ id }) => standing.waiting.includes(id))
          ? ("needsYou" as const)
          : markOfThread(standing, thread),
        worksBelow: helpers.some(({ state }) => state === "running"),
        awaited: standing.awaited[thread.id] ?? [],
      };
    });
  const busy = all
    .filter(({ mark }) => mark !== undefined)
    .toSorted((one, other) => byPress({ ...one, press: one.mark }, { ...other, press: other.mark }));
  const atRest = all
    .filter(({ mark }) => mark === undefined)
    .toSorted((one, other) => other.thread.updatedAt - one.thread.updatedAt);
  const [first, ...others] = busy;
  const lead = first ?? atRest[0];
  // That a project is where every new one is says nothing.
  const zone = zones.find(({ id, isUsual }) => id === project.zoneId && !isUsual);
  return {
    /** The thread of which it says more: the most pressing one, or where all rest the last that was at work. */
    lead,
    /** The others that work or wait, and how many more there are of these. */
    busy: others.slice(0, MOST_SHOWN),
    more: Math.max(0, others.length - MOST_SHOWN),
    awake: awakeIn(environments),
    facts: [
      environmentFacts(environments),
      {
        order: 800,
        ids: [],
        facts: zone === undefined ? [] : [{ id: "zone", sign: "zone", text: `Zone ${zone.name}` }],
      },
    ] satisfies ReadonlyArray<FactGroup>,
  };
}
