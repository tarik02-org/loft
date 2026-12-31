import { showHidden } from "@loft/domain/hiddenText";
import { ownCall } from "@loft/domain/OwnTool";
import { isSentOut } from "@loft/domain/replies";
import { looseFiles } from "@loft/domain/Citation";
import { byUrgency, isLeave } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import type { ThreadLook } from "@loft/domain/ThreadView";
import type * as Thread from "@loft/domain/Thread";
import * as Elapsed from "@loft/utils/Elapsed";
import { endedOf } from "@loft/utils/unfinishedMarkdown";

import { inWords } from "@loft/domain/providerWords";
import type { Entry, Message, Shown, Woken } from "#/timeline/entry.ts";
import { changedFiles } from "#/timeline/changedFiles.ts";
import { deedOf, opensByItself, showsAll, sightOf, standsAlone } from "#/timeline/inSight.ts";
import type { Deed } from "#/timeline/inSight.ts";
import { goesOnNow } from "#/timeline/row.ts";
import type { QuietTurn } from "#/timeline/quiet.ts";
import type { Expanded, Row, RowOf, TimelineInput, Work, WorkUnder } from "#/timeline/row.ts";
import { groupSummary, sameKind } from "#/timeline/toolLabels.ts";
import * as RowId from "#/timeline/rowId.ts";

// What of a turn is folded, and what stands together.

type UserItem = Extract<Thread.ItemContent, { readonly _tag: "User" }>;

/**
 * Without rows that say what stands elsewhere: why a run failed, if that is said below the conversation, and errors that
 * came again and again as the same was tried, whatever numbers a service puts beside its words. Those that somebody was
 * led to are there.
 */
export function eachReasonOnce(
  rows: ReadonlyArray<Row>,
  saidBelow: string | undefined,
  expanded: Expanded,
): ReadonlyArray<Row> {
  const isLeftOut = (row: Row, index: number): boolean => {
    const next = rows[index + 1];
    return (
      row.kind === "error" &&
      !expanded.has(row.id) &&
      (row.id === saidBelow || (next?.kind === "error" && inWords(next.text) === inWords(row.text)))
    );
  };
  return rows.some(isLeftOut) ? rows.filter((row, index) => !isLeftOut(row, index)) : rows;
}

const SUMMING_UP = { kind: "thinking", label: "Compacting the thread", icon: "bot" } as const;
const STARTING = { kind: "thinking", label: "Starting the agent", icon: "bot" } as const;

const WRITING: Row = {
  kind: "thinking",
  id: RowId.ACTIVITY,
  label: "Writing",
  icon: "pencil",
  expanded: false,
  holds: [],
};

/**
 * While the thread waits until its conversation is summed up, which may take a model some time, or until its agent can
 * begin: the line for what goes on now says that. Without one it has its own, at the end.
 */
function withSumming(rows: ReadonlyArray<Row>, others: ReadonlyArray<Row>, { live, running }: Pending) {
  const now = rows.findLast(goesOnNow);
  const isStarting = live.summingUpSince === undefined;
  const since = live.summingUpSince ?? live.startingSince;
  if (since === undefined || (isStarting && !running)) {
    return [...rows, ...others];
  }
  if (now === undefined && isStarting) {
    return [...rows, ...others, { ...STARTING, id: RowId.ACTIVITY, since, expanded: false, holds: [] }];
  }
  if (now === undefined) {
    const own: Row = { ...SUMMING_UP, id: RowId.SUMMING_UP, since, isToStop: !running, expanded: false, holds: [] };
    return [...rows, ...others, own];
  }
  const { id, groupId, expanded, holds } = now;
  const summing: Row = {
    ...(isStarting ? STARTING : SUMMING_UP),
    id,
    since,
    ...(groupId === undefined ? {} : { groupId }),
    expanded,
    holds,
  };
  return [...rows.map((row) => (row === now ? summing : row)), ...others];
}

/** With messages that no agent has taken yet, at the end right above the composer. */
export const withSent = (rows: ReadonlyArray<Row>, sent: ReadonlyArray<Row>): ReadonlyArray<Row> => [...rows, ...sent];

/**
 * With all that is not in the conversation yet. A handover is above the message that it is for, where its note comes;
 * while the agent works that is only the one after, so it is at the very end.
 */
export function withPending(rows: ReadonlyArray<Row>, pending: Pending): ReadonlyArray<Row> {
  const { turns, sent, handover, live } = pending;
  const isLater = handover?.since === undefined && turns.at(-1)?.state === "running";
  const [above, below] = handover === undefined ? [[], []] : isLater ? [[], [handover]] : [[handover], []];
  const comes = [...above, ...sent];
  return comes.length === 0 &&
    below.length === 0 &&
    live.summingUpSince === undefined &&
    live.startingSince === undefined
    ? rows
    : withSumming(withSent(rows, comes), below, pending);
}

/** What waits for the person, as rows: last what an agent does not go on without. */
export const askedRows = (
  requests: ReadonlyArray<Request>,
  children: ReadonlyArray<Pick<Thread.Thread, "id" | "title">>,
): ReadonlyArray<RowOf<"request">> => {
  const waiting = requests.filter(({ answer }) => answer === null);
  return byUrgency(waiting.toReversed())
    .toReversed()
    .map((request) => ({
      kind: "request",
      id: request.id,
      request,
      by: children.find(({ id }) => id === request.threadId)?.title,
    }));
};

/** With what waits for the person at the very end, where they come to it, and not at the calls. */
export const withAsked = (rows: ReadonlyArray<Row>, asked: ReadonlyArray<RowOf<"request">>): ReadonlyArray<Row> =>
  asked.length === 0 ? rows : [...rows.filter(({ kind }) => kind !== "request"), ...asked];

interface Pending {
  readonly turns: ReadonlyArray<Pick<Thread.Turn, "state">>;
  /** Messages that no agent has taken yet. */
  readonly sent: ReadonlyArray<Row>;
  readonly handover: RowOf<"handover"> | undefined;
  readonly live: Thread.Live;
  readonly running: boolean;
}

/** As the agent was told of it. */
const requestText = ({ cause, headers, body, isCut }: Thread.OutsideRequest) =>
  cause === undefined
    ? [
        `headers: ${JSON.stringify(headers)}`,
        isCut ? `The body starts like this. The attachment has all of it: ${body}` : `body: ${body.trim()}`,
      ].join("\n")
    : body.trim();

/** The request that an automation sent a message for, as a row shows it. */
export const requestIn = (content: Thread.ItemContent): string | undefined =>
  content._tag === "User" && content.request !== undefined ? requestText(content.request) : undefined;

const waits = (entry: Entry) => entry._tag === "Request" && entry.request.answer === null;
const isActive = (entry: Entry) =>
  entry._tag === "Subagent" && (entry.subagent.state === "running" || entry.subagent.state === "waiting");
/** Whether the agent still has to hear what it comes to: a call that it went on without, or a subagent. */
const isBeside = (entry: Entry) =>
  isActive(entry) ||
  (entry._tag === "Work" &&
    entry.work.content._tag === "Call" &&
    (entry.work.content.goesOn === true || entry.work.content.isUnheard === true));
/** What stays in sight when the turn is folded, besides its answer. */
function neverFolds(entry: Entry): boolean {
  switch (entry._tag) {
    case "Message":
      // Somebody in a service has it, so it is more than a word on the way to the answer.
      return isSentOut(entry.text);
    case "Work":
      return isBeside(entry);
    case "Subagent":
      return isActive(entry) || entry.subagent.state === "failed" || entry.subagent.state === "blocked";
    case "Report":
      return entry.report.state !== "done";
    case "Note":
      return entry.folds !== true;
    case "Error":
    case "Steer":
    case "Woken":
    case "Plugin":
    case "Files":
    case "Cards":
      return true;
    // Leave is of the call, and folds with that.
    case "Request":
      return entry.request.answer === null || !isLeave(entry.request.ask);
  }
}

const userRow = (
  { id, at, name, item, steer }: Pick<RowOf<"user">, "id" | "at" | "item" | "steer"> & { readonly name: string },
  {
    text,
    from,
    by,
    access,
    writer,
    report,
    request,
    attachments = [],
    captures = [],
    citations = [],
    lineComments = [],
    folders = [],
    credentials = [],
  }: UserItem,
): RowOf<"user"> => ({
  kind: "user",
  id,
  at,
  item,
  text,
  files: looseFiles({ attachments, captures, citations }),
  lineComments,
  folders,
  credentials,
  captures: captures.map((capture, index) => ({
    ...capture,
    id: capture.id ?? `${name}:${index}`,
    files: attachments.filter(({ id: file }) => capture.attachmentIds.includes(file)),
  })),
  fromAgent: from === "agent",
  by,
  access: from === "outside" && writer === undefined && report === undefined ? (access ?? "") : undefined,
  writer,
  isReport: report !== undefined,
  isAutomatic: from === "automation",
  request: request === undefined ? undefined : requestText(request),
  steer,
});

/** Those that no agent has taken. Each goes by the same name as where it was sent from. */
export function waitingRows(
  messages: ReadonlyArray<Thread.WaitingMessage>,
  isAtWork: boolean,
): ReadonlyArray<RowOf<"user">> {
  const first = messages.find(({ isHeld }) => isHeld === undefined);
  return messages.map((message) => {
    const { id, at, content, isHeld } = message;
    const name = content.sentAs ?? RowId.sent(id);
    // As it is once it is taken, or it would change its shape then: the first one begins a turn, unless there is one.
    const steer = isHeld === undefined && (isAtWork || message !== first);
    return { ...userRow({ id: name, at, name, item: undefined, steer }, content), waits: message };
  });
}

const promptRows = (item: Thread.ItemHead | undefined, steer: boolean, expanded: Expanded): ReadonlyArray<Row> => {
  if (item?.content._tag !== "User") {
    return [];
  }
  const { note, text } = item.content;
  const id = RowId.item(item.position);
  // It is for the agent, and people see in a line that it was told.
  return note === undefined
    ? [userRow({ id, at: item.createdAt, name: id, item, steer }, item.content)]
    : [{ kind: "note", id, at: item.createdAt, label: showHidden(note), text, item, expanded: expanded.has(id) }];
};

const wokenRow = ({ id, at, happening, item, index }: Woken, expanded: Expanded): Row => ({
  kind: "woken",
  id,
  at,
  happening,
  item,
  index,
  expanded: expanded.has(id),
});

type View = Pick<TimelineInput, "expanded" | "look"> & {
  readonly now?: ThreadLook["now"];
};
/** What a person can choose of; nothing for what is always in sight. */
function deedIn(entry: Entry): Deed | undefined {
  switch (entry._tag) {
    case "Work":
      return deedOf(entry.work);
    case "Subagent":
      return "subagent";
    case "Message":
      return "words";
    case "Steer":
    case "Woken":
    case "Files":
    case "Cards":
    case "Request":
    case "Report":
    case "Note":
    case "Plugin":
    case "Error":
      return undefined;
  }
}
/** What is behind the line of its turn also while the rest is not, as the person does not want to see any. */
function offIn(
  entries: ReadonlyArray<Entry>,
  { view }: ThreadLook,
  answers: ReadonlyArray<ReadonlyArray<Message>>,
  now?: ThreadLook["now"],
) {
  const foldsWords = now !== undefined && view["content.words"] === "active";
  if (showsAll(view) && !foldsWords) {
    return new Set<Entry>();
  }
  const last = isWork(entries.at(-1)) ? [] : lastSaid(entries);
  const said = new Set<Entry>([...answers.flat(), ...last.filter((message) => !foldsWords || !message.isSaid)]);
  return new Set(
    entries.filter((entry) => {
      const deed = deedIn(entry);
      const past = foldsWords && entry._tag === "Message" && entry.id !== now?.step;
      return deed !== undefined && (past || sightOf(view, deed).isOff) && !said.has(entry) && !neverFolds(entry);
    }),
  );
}
const isKeptIn = (entry: Entry, { view }: ThreadLook): boolean => {
  const deed = deedIn(entry);
  return deed !== undefined && sightOf(view, deed).isKept;
};
const holdsOf = (hidden: ReadonlySet<Entry>) => [...hidden].map(idOf);

interface Hiding {
  /** What a folded turn does not show. */
  readonly folded: ReadonlySet<Entry>;
  /** What an open one does not show either. */
  readonly off: ReadonlySet<Entry>;
  /** Whether it is open until somebody folds it. */
  readonly isOpenAtFirst: boolean;
}
/** How far a turn is open, and what of it is not there then. */
function foldFor(turn: number, { expanded }: View, { folded, off, isOpenAtFirst }: Hiding) {
  const [opens, byHand, whole] = [RowId.fold(turn), RowId.foldedByHand(turn), RowId.whole(turn)];
  const all = new Set([...folded, ...off]);
  const isWhole = expanded.has(whole);
  const holds = holdsOf(all);
  if (off.size === all.size) {
    // There is nothing between folded and whole.
    const header = { expanded: isWhole && all.size > 0, toggles: [whole], opens: whole, rest: undefined, holds };
    return { header, isWhole, hidden: isWhole ? NOTHING_HIDDEN : all };
  }
  const isOpen = expanded.has(opens) || (isOpenAtFirst && !expanded.has(byHand));
  const toggles = !isOpenAtFirst
    ? [opens]
    : isOpen
      ? [opens, byHand].filter((name) => expanded.has(name) === (name === opens))
      : [byHand];
  const rest = isOpen && off.size > 0 ? { toggles: whole, expanded: isWhole, holds: holdsOf(off) } : undefined;
  return {
    header: { expanded: isOpen, toggles, opens, rest, holds },
    isWhole: isOpen && isWhole,
    hidden: !isOpen ? all : isWhole ? NOTHING_HIDDEN : off,
  };
}
const NOTHING_HIDDEN: ReadonlySet<Entry> = new Set();

/**
 * With the work of a turn in the row under its last answer in place of the line, if that is to be hidden. What has no
 * answer keeps the line, or nobody could unfold it.
 */
function withWorkUnder(rows: ReadonlyArray<Row>, work: WorkUnder): ReadonlyArray<Row> {
  const at = rows.findLastIndex((row) => row.kind === "assistant" && row.final);
  return at === -1
    ? rows.map((row) => (row.kind === "turn-fold" ? Object.assign({}, row, { place: "above" as const }) : row))
    : rows.map((row, index) => (index === at ? Object.assign({}, row, { work }) : row));
}
const stepsIn = (entries: ReadonlyArray<Entry>, holds: ReadonlyArray<string>): number => {
  const held = new Set(holds);
  return entries.filter((entry) => isWork(entry) && held.has(idOf(entry))).length;
};

/** `goesOn` is for a part of a turn that has not its end. */
export function turnRows(turn: Shown, isLatest: boolean, view: View, goesOn = false): ReadonlyArray<Row | QuietTurn> {
  const { expanded } = view;
  const rows = [...promptRows(turn.prompt, false, expanded), ...turn.woken.map((woken) => wokenRow(woken, expanded))];
  if (isLatest && turn.isWorking) {
    return [...rows, ...workingRows(turn, view)];
  }
  if (goesOn) {
    // The line over all of it, which folds it, is where its end is.
    const { answers } = answersWithin(turn.entries);
    const off = expanded.has(RowId.whole(turn.first)) ? NOTHING_HIDDEN : offIn(turn.entries, view.look, answers);
    return [
      ...rows,
      ...rowsOf(
        turn.entries.filter((entry) => !off.has(entry)),
        view,
        { within: answers },
      ),
    ];
  }
  const isOpen = isLatest && turn.isStopped;
  // A stopped turn stays open until the next one, but for what nobody wants to see.
  return isOpen && offIn(turn.entries, view.look, []).size === 0
    ? [
        ...rows,
        ...rowsOf(turn.entries, view, { within: answersWithin(turn.entries).answers }),
        { kind: "interrupted", id: RowId.stopped(turn.first) },
      ]
    : [...rows, ...(quietRows(turn, view) ?? finishedRows(turn, view, isOpen))];
}

function workingRows(turn: Shown, given: View): ReadonlyArray<Row> {
  const last = turn.entries.at(-1);
  const step = turn.entries.findLast((entry) => deedIn(entry) !== undefined);
  const view = { ...given, now: { turn: turn.first, step: step === undefined ? undefined : idOf(step) } };
  const { expanded, look } = view;
  // The work at the end shows as one line that says what goes on now.
  const tail = turn.entries.length - turn.entries.findLastIndex((entry) => entry._tag !== "Work") - 1;
  const tailed = turn.entries
    .slice(turn.entries.length - tail)
    .flatMap((entry) => (entry._tag === "Work" ? [entry.work] : []));
  // What the agent waits for is at the end also where something came after it, such as a message of a person. An agent
  // that has said something since does not wait any more.
  const before =
    tailed.some((work) => work.status === "running") || turn.entries.some(waits)
      ? undefined
      : turn.entries
          .slice(turn.entries.findLastIndex((entry) => entry._tag === "Message") + 1)
          .findLast((entry) => entry._tag === "Work" && entry.work.status === "running" && !isBeside(entry));
  const all = before?._tag === "Work" ? [before.work, ...tailed] : tailed;
  const running = all.findLast((work) => work.status === "running");
  // What was folded as it rested stays so. What it did since is in sight until the end.
  const { answers, rested } = answersWithin(turn.entries);
  const off = offIn(turn.entries, look, answers, view.now);
  const offWorks = new Set([...off].flatMap((entry) => (entry._tag === "Work" ? [entry.work] : [])));
  const fold = foldFor(turn.first, view, {
    folded: hiddenIn(turn.entries.slice(0, rested), answers, endedIn(turn.entries.slice(rested)), look),
    off: new Set([...off].filter((entry) => entry._tag !== "Work" || entry.work !== running)),
    isOpenAtFirst: !look.view.folds,
  });
  const { hidden } = fold;
  const isBehind = (work: Work) => !fold.isWhole && offWorks.has(work);
  // Of a thought that nobody wants to see only that there is one is said. All else that goes on now is seen.
  const isSecret = running?.content._tag === "Thought" && isBehind(running);
  const shown = all.filter((work) => !isBehind(work) || (work === running && !isSecret));
  // Where each has a line of its own, only what goes on now is in the one that says so.
  const isEach = !look.view.isTogether;
  // One that stands alone is a line by itself, and what is before it is over.
  const cut = isEach
    ? 0
    : shown.findLastIndex((work) => work !== running && standsAlone(look.view, work, view.now)) + 1;
  const works = isEach ? shown.filter((work) => work === running) : shown.slice(cut);
  // One that goes on beside others has its line already, and keeps it as they end: else that would go, and come again
  // with the next one.
  const hasLine = running !== undefined && running !== tailed.at(-1) && tailed.includes(running);
  const done = shown.filter((work) => work !== running || hasLine);
  const said = turn.entries.slice(0, turn.entries.length - tail).filter((entry) => entry !== before);
  const begun: ReadonlyArray<Row> = [
    {
      kind: "working",
      id: RowId.working(turn.first),
      since: turn.at,
      groupId: RowId.fold(turn.first),
      ...fold.header,
      place: look.view.line,
    },
    ...rowsOf(
      said.filter((entry) => !hidden.has(entry)),
      view,
      { within: answers },
    ),
  ];
  const rows: Row[] = [
    ...(look.view.line === "hidden" && fold.header.holds.length > 0
      ? withWorkUnder(begun, {
          id: RowId.fold(turn.first),
          toggles: fold.header.toggles,
          expanded: fold.header.expanded,
          rest: fold.header.rest,
          took: undefined,
          steps: stepsIn(turn.entries, fold.header.holds),
          activeAgents: 0,
          askedBy: undefined,
        })
      : begun),
  ];
  // The live line only shows a few words. An active step opens in its own row instead.
  if (
    running !== undefined &&
    sightOf(look.view, deedOf(running)).content === "active" &&
    opensByItself(look.view, running, view.now)
  ) {
    return [...rows, ...workRows(shown, view)];
  }
  rows.push(...workRows(isEach ? done : shown.slice(0, cut), view));
  const groupId = RowId.group(works[0]?.id ?? "");
  const open = expanded.has(groupId);
  const together = works.map(({ id }) => id);
  const now =
    isSecret && works.length > 0
      ? { ...running, content: { _tag: "Thought", text: "" } as const }
      : (works.findLast((work) => work.status === "running") ?? works.at(-1));
  // Where each has a line of its own, one that is over would be there twice.
  const thought = tailed.findLast(
    (work) =>
      look.view["content.thinking"] !== "active" &&
      work.content._tag === "Thought" &&
      (!isEach || work === running) &&
      !isBehind(work) &&
      shown.indexOf(work) >= cut,
  );
  const group: ReadonlyArray<Row> = open ? [{ kind: "work-group", id: RowId.groupContent(groupId), works }] : [];
  if (now !== undefined && now.status !== "failed" && now.status !== "stopped") {
    rows.push(
      {
        kind: "work-live",
        id: RowId.ACTIVITY,
        groupId,
        work: now,
        thought,
        steps: works.length,
        expanded: open,
        holds: together,
      },
      ...group,
    );
    return rows;
  }
  if (last?._tag === "Message" && last.streaming) {
    return rows;
  }
  if (turn.entries.some(waits)) {
    // What goes on is that a person is asked, which its card says.
    return rows;
  }
  rows.push(
    now === undefined
      ? {
          kind: "thinking",
          id: RowId.ACTIVITY,
          label: "Thinking",
          icon: "brain",
          expanded: false,
          holds: together,
          isJustAsked: last !== undefined && asksAnew(last),
        }
      : {
          kind: "thinking",
          id: RowId.ACTIVITY,
          label: "Thinking",
          icon: "brain",
          groupId,
          thought,
          expanded: open,
          holds: together,
        },
    ...group,
  );
  return rows;
}

/** The last that the agent said, with what it said right before that. */
function lastSaid(entries: ReadonlyArray<Entry>): ReadonlyArray<Message> {
  const end = entries.findLastIndex((entry) => entry._tag === "Message") + 1;
  const start = entries.findLastIndex(
    (entry, index) =>
      index < end && !(entry._tag === "Message" && entry.goesOn && entries[index - 1]?._tag === "Message"),
  );
  return entries.slice(Math.max(0, start), end).flatMap((entry) => (entry._tag === "Message" ? [entry] : []));
}

/** Where the agent has something new to answer: a message, or what came of something that it had begun or waits for. */
const asksAnew = (entry: Entry) =>
  entry._tag === "Steer" ||
  entry._tag === "Report" ||
  entry._tag === "Woken" ||
  (entry._tag === "Note" && entry.item.content._tag === "Outcome");
const isWork = (entry: Entry | undefined) =>
  entry?._tag === "Subagent" || (entry?._tag === "Work" && entry.work.content._tag === "Call");

const isOfPerson = (entry: Entry) =>
  entry._tag === "Steer" && entry.message.content._tag === "User" && entry.message.content.from === undefined;

/**
 * What the agent had answered in the middle of a turn, each as what it said in one go: before it was asked anew, and to a
 * person also before it went on with a call. Anything else that it said before a call only says what it does next. It has
 * rested after the last answer that no call followed, up to `rested`.
 */
function answersWithin(entries: ReadonlyArray<Entry>) {
  const answers: Array<ReadonlyArray<Message>> = [];
  let start = 0;
  let rested = 0;
  /** Whether a person has asked, and was not answered yet. */
  let isAsked = false;
  /** Answers whether there was something. */
  const take = (end: number) => {
    const said = lastSaid(entries.slice(start, end));
    if (said.length > 0) {
      answers.push(said);
    }
    return said.length > 0;
  };
  for (const [index, entry] of entries.entries()) {
    if (isWork(entry)) {
      if (isAsked && take(index)) {
        isAsked = false;
      }
      start = index + 1;
    } else if (asksAnew(entry)) {
      if (take(index)) {
        rested = index;
      }
      start = index + 1;
      isAsked = isOfPerson(entry);
    } else if (entry._tag === "Message" && entry.isRest === true) {
      take(index + 1);
      rested = index + 1;
      start = index + 1;
      isAsked = false;
    }
  }
  return { answers, rested };
}

/** The calls that have ended beside the agent, of which these entries tell it. */
const endedIn = (entries: ReadonlyArray<Entry>): ReadonlySet<string> =>
  new Set(
    entries.flatMap((entry) =>
      entry._tag === "Note" && entry.item.content._tag === "Outcome" && entry.item.content.state !== "silent"
        ? [entry.item.content.callId]
        : [],
    ),
  );

/** What is not shown while the turn is folded. `ended` are calls that stay in sight, as nothing was said of them yet. */
function hiddenIn(
  entries: ReadonlyArray<Entry>,
  answers: ReadonlyArray<ReadonlyArray<Message>>,
  ended: ReadonlySet<string>,
  look: ThreadLook,
): ReadonlySet<Entry> {
  const said = new Set<Entry>(answers.flat());
  const steered = entries.findIndex(({ _tag }) => _tag === "Steer");
  const hidden = new Set(
    entries.filter(
      (entry, index) =>
        !said.has(entry) &&
        !neverFolds(entry) &&
        !isKeptIn(entry, look) &&
        !(entry._tag === "Work" && ended.has(entry.work.id)) &&
        // What it did after a message is in the flow, as what came of that.
        (steered === -1 || index < steered || (entry._tag !== "Work" && entry._tag !== "Subagent")),
    ),
  );
  // Thoughts alone are nothing that it did.
  const shown = entries.filter((entry) => !hidden.has(entry));
  for (const [index, entry] of shown.entries()) {
    if (entry._tag === "Work" && shown[index - 1]?._tag !== "Work") {
      const end = shown.findIndex((one, at) => at > index && one._tag !== "Work");
      const together = shown.slice(index, end === -1 ? undefined : end);
      if (!together.some(isWork) && !together.some((one) => isKeptIn(one, look))) {
        for (const thought of together) {
          hidden.add(thought);
        }
      }
    }
  }
  return hidden;
}

/** With the files that it has changed right under its answer: what came later is not about them. */
function withFiles(rows: ReadonlyArray<Row>, files: RowOf<"changed"> | undefined): ReadonlyArray<Row> {
  const answer = rows.findLastIndex(({ kind }) => kind === "assistant");
  return files === undefined ? rows : rows.toSpliced(answer === -1 ? rows.length : answer + 1, 0, files);
}

/** One line for all of the turn, however often somebody wrote meanwhile, and under it what is in sight without it. */
function finishedRows(turn: Shown, given: View, staysOpen = false): ReadonlyArray<Row> {
  const { entries } = turn;
  // What is only there while the agent works can be looked at also later.
  const view = given.look.now?.turn === turn.first ? { ...given, now: given.look.now } : given;
  const spent = view.look.view.hasPrice ? turn.spent : undefined;
  // What it said on the way is no answer where it ended with nothing.
  const last = turn.saidNothing ? [] : lastSaid(entries);
  const answers = {
    within: answersWithin(entries).answers.filter((said) => said.at(-1) !== last.at(-1)),
    last,
    goesOn: entries.some(isBeside),
  };
  const lastWord = entries.findLastIndex(({ _tag }) => _tag === "Message");
  const off = offIn(entries, view.look, [...answers.within, last], view.now);
  const { header, isWhole, hidden } = foldFor(turn.first, view, {
    folded: hiddenIn(entries, [...answers.within, last], endedIn(entries.slice(lastWord + 1)), view.look),
    off,
    isOpenAtFirst: staysOpen || !view.look.view.folds,
  });
  const { holds } = header;
  // It is there also with nothing behind it, or it would come and go each time that the agent rests and goes on.
  // And over an answer that was cut off, which would look whole otherwise. Nobody is told of thoughts that they do not
  // want to see.
  const isNothing = !isWhole && holds.length === off.size;
  if ((holds.length === 0 || isNothing) && !entries.some(isWork) && !turn.isStopped && !turn.saidNothing) {
    return rowsOf(
      entries.filter((entry) => !hidden.has(entry)),
      view,
      answers,
      spent,
    );
  }
  const files = view.look.view.hasFiles ? changedFiles(entries) : [];
  const duration = Elapsed.exactly(turn.endedAt - turn.at);
  const place = view.look.view.line;
  const askedBy = turn.askedBy === undefined ? undefined : `asked by ${showHidden(turn.askedBy.join(", "))}`;
  const activeAgents = entries.filter(isActive).length;
  const rows: ReadonlyArray<Row> = [
    {
      kind: "turn-fold",
      id: RowId.fold(turn.first),
      at: turn.at,
      label: [
        turn.isStopped ? `You stopped after ${duration}` : `Worked for ${duration}`,
        ...(askedBy === undefined ? [] : [askedBy]),
      ].join(", "),
      ...header,
      activeAgents,
      place,
    },
    ...withFiles(
      rowsOf(
        entries.filter((entry) => !hidden.has(entry)),
        view,
        answers,
        spent,
      ),
      files.length === 0 ? undefined : { kind: "changed", id: RowId.changed(turn.first), files },
    ),
  ];
  return place === "hidden"
    ? withWorkUnder(rows, {
        id: RowId.fold(turn.first),
        toggles: holds.length === 0 ? [] : header.toggles,
        expanded: header.expanded,
        rest: header.rest,
        took: turn.isStopped ? `Stopped after ${duration}` : duration,
        steps: stepsIn(entries, holds),
        activeAgents,
        askedBy,
      })
    : rows;
}

/** That a call was silent, in a turn that nobody need know of. */
const isSilent = (entry: Entry) => entry._tag === "Note" && entry.folds === true;
/** Whether it only looks at a call that goes on, or mutes it: that is no work of its own. */
const isAboutSilence = ({ work: { content } }: Extract<Entry, { readonly _tag: "Work" }>): boolean => {
  const own = content._tag === "Call" ? ownCall(content.call.name, content.call.arguments) : undefined;
  return own?.tool === "left_call" && own.given.do !== "stop";
};

/** What wakes an agent, among what is in a turn. */
const isNews = ({ _tag }: Entry) => _tag === "Plugin" || _tag === "Woken" || _tag === "Report";
const positionOf = (entry: Entry): number => (entry._tag === "Plugin" ? entry.item.position : 0);

/**
 * A turn that nobody need know of, but for what woke the agent; nothing for any other. It is one as any other too where
 * something else of it stays in sight, such as a file or a call that goes on.
 */
function quietRows(turn: Shown, view: View): ReadonlyArray<Row | QuietTurn> | undefined {
  const { entries, quietAt } = turn;
  if (quietAt === undefined || entries.some((entry) => neverFolds(entry) && !isNews(entry))) {
    return undefined;
  }
  // What came after its end wakes the agent for the next one.
  const isLater = (entry: Entry) => isNews(entry) && positionOf(entry) > quietAt;
  const came = entries.filter((entry) => isNews(entry) && !isLater(entry));
  const comes = entries.filter(isLater);
  const all = entries.filter((entry) => !isNews(entry));
  // Of a silence nothing is left, unless the agent did more about it than to look.
  const isNothing =
    all.some(isSilent) && !all.some((entry) => isWork(entry) && !(entry._tag === "Work" && isAboutSilence(entry)));
  const did = isNothing ? [] : all;
  const holds = holdsOf(new Set(did));
  const took: Row = {
    kind: "took",
    id: RowId.fold(turn.first),
    at: turn.at,
    label: `Worked for ${Elapsed.exactly(turn.endedAt - turn.at)}`,
  };
  const answers: Answers = { within: [] };
  return [
    ...rowsOf(came, view, answers),
    {
      kind: "quiet",
      rows: holds.length === 0 ? [] : [took, ...rowsOf(did, view, answers)],
      holds: [took.id, ...holds],
      usual: isNothing ? [] : finishedRows({ ...turn, entries: entries.filter((entry) => !isLater(entry)) }, view),
    },
    ...rowsOf(comes, view, answers),
  ];
}

/** What an entry goes by on the page. */
function idOf(entry: Entry): string {
  switch (entry._tag) {
    case "Work":
      return entry.work.id;
    case "Subagent":
      return entry.subagent.id;
    case "Woken":
      return entry.woken.id;
    case "Request":
      return entry.request.id;
    case "Message":
    case "Steer":
    case "Report":
    case "Files":
    case "Cards":
    case "Note":
    case "Plugin":
    case "Error":
      return entry.id;
  }
}

interface Answers {
  /** Those in the middle of the turn. */
  readonly within: ReadonlyArray<ReadonlyArray<Message>>;
  /** The one that it ends with; none while it goes on. */
  readonly last?: ReadonlyArray<Message>;
  /** Whether the turn goes on once something ends that is beside it. */
  readonly goesOn?: boolean;
}

/** What there is to see of a message by now, where more of it may come. */
const saidOf = ({ text, streaming, isSaid = false }: Message, { answers }: ThreadLook): string =>
  !streaming || isSaid || answers === "written" ? text : answers === "paragraphs" ? endedOf(text) : "";

/** Entries as rows, with neighboring work in one group and neighboring subagents in one list. */
function rowsOf(
  entries: ReadonlyArray<Entry>,
  view: View,
  { within, last = [], goesOn = false }: Answers,
  spent?: Shown["spent"],
): ReadonlyArray<Row> {
  const { expanded, look } = view;
  const rows: Row[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined) {
      continue;
    }
    switch (entry._tag) {
      case "Message": {
        const said = saidOf(entry, look);
        const answer = [...within, last].find((all) => all.at(-1) === entry) ?? [];
        const streaming = entry.streaming && (look.answers === "written" ? "written" : "paragraphs");
        const row: Row = {
          kind: "assistant",
          id: entry.id,
          at: entry.at,
          text: said,
          streaming,
          final: answer.length > 0,
          isWithin: within.includes(answer) || (goesOn && answer === last),
          spent: entry === last.at(-1) ? spent : undefined,
          answer: answer.map(({ text, item }) => ({ text, item })),
          item: entry.item,
        };
        rows.push(...(said === "" ? [] : [row]), ...(streaming === "paragraphs" ? [WRITING] : []));
        break;
      }
      case "Steer":
        rows.push(...promptRows(entry.message, true, expanded));
        break;
      case "Woken":
        rows.push(wokenRow(entry.woken, expanded));
        break;
      case "Files":
        rows.push({ kind: "files", id: entry.id, along: entry.along });
        break;
      case "Cards":
        rows.push({ kind: "cards", id: entry.id, cards: entry.cards });
        break;
      case "Request": {
        const { by, request, call } = entry;
        const { id, ask, answer: given, leftAt, threadId, callId } = request;
        rows.push(
          given === null
            ? { kind: "request", id, request, by }
            : { kind: "answered", id, ask, answer: given, leftAt, by, threadId, callId, call },
        );
        break;
      }
      case "Report":
        rows.push({ kind: "report", id: entry.id, at: entry.at, report: entry.report });
        break;
      case "Note": {
        const { id, at, label, text, item, choice } = entry;
        rows.push({ kind: "note", id, at, label, text, item, choice, expanded: expanded.has(id) });
        break;
      }
      case "Plugin": {
        const { id, at, item, content } = entry;
        rows.push({ kind: "plugin", id, at, item, content, expanded: expanded.has(id) });
        break;
      }
      case "Error":
        rows.push({
          kind: "error",
          id: entry.id,
          at: entry.at,
          title: entry.title,
          text: entry.text,
          item: entry.item,
        });
        break;
      case "Subagent": {
        const subagents = [entry.subagent];
        for (let next = entries[index + 1]; next?._tag === "Subagent"; next = entries[index + 1]) {
          subagents.push(next.subagent);
          index += 1;
        }
        rows.push({ kind: "subagents", id: RowId.subagents(entry.subagent.id), subagents });
        break;
      }
      case "Work": {
        const works = [entry.work];
        for (let next = entries[index + 1]; next?._tag === "Work"; next = entries[index + 1]) {
          works.push(next.work);
          index += 1;
        }
        rows.push(...workRows(works, view));
        break;
      }
    }
  }
  return rows;
}

function workRows(all: ReadonlyArray<Work>, view: View): ReadonlyArray<Row> {
  const { look, now } = view;
  const isAlone = (work: Work) => !look.view.isTogether || standsAlone(look.view, work, now);
  const groups: Array<Array<Work>> = [];
  for (const [index, work] of all.entries()) {
    const before = all[index - 1];
    const last = groups.at(-1);
    if (last === undefined || before === undefined || isAlone(work) || isAlone(before)) {
      groups.push([work]);
    } else {
      last.push(work);
    }
  }
  return groups.flatMap((works) => rowsOfGroup(works, view));
}

function rowsOfGroup(works: ReadonlyArray<Work>, { expanded, look, now }: View): ReadonlyArray<Row> {
  const [first] = works;
  if (first === undefined || works.length === 1) {
    return works.map((work) => ({
      kind: "work",
      id: work.id,
      work,
      ...(opensByItself(look.view, work, now) ? { isOpen: true as const } : {}),
    }));
  }
  const groupId = RowId.group(first.id);
  const open = expanded.has(groupId);
  return [
    {
      kind: "work-toggle",
      id: RowId.groupToggle(groupId),
      groupId,
      at: first.at,
      summary: groupSummary(works),
      icon: sameKind(works),
      failed: works.findLast(({ content }) => content._tag === "Call")?.status === "failed",
      expanded: open,
      holds: works.map(({ id }) => id),
    },
    ...(open ? [{ kind: "work-group", id: RowId.groupContent(groupId), works } as const] : []),
  ];
}
