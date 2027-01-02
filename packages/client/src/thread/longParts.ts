import { answerOf } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import type * as Thread from "@loft/domain/Thread";
import { ItemContent } from "@loft/domain/Thread";
import { partsBeside, partsFor } from "@loft/domain/replies";
import { putParts } from "@loft/domain/itemParts";
import { ask } from "@loft/plugin/host/ask";
import { queryOptions, useQueries } from "@tanstack/react-query";
import { NotFound } from "@loft/domain/error";
import * as Schema from "effect/Schema";
import { createContext, useContext, useEffect, useMemo } from "react";

import { wantRest } from "#/thread/rest.ts";
import type { AgentAnswer } from "#/timeline/mail.ts";
import { resultOfLeft } from "#/timeline/outcomes.ts";
import type { RowOf, Said, Work } from "#/timeline/row.ts";

// Long texts and lists of a thread's items: rows have only their beginnings, and read the rest once it is wanted.

const isNotFound = Schema.is(NotFound);
const decodeContent = Schema.decodeUnknownSync(ItemContent);
const encodeContent = Schema.encodeSync(ItemContent);

const partsKey = (threadId: Thread.ThreadId) => [...KEYS.content, threadId] as const;
/** The time given to what is not all of a part. */
const SEEN = 1;

/** It never changes. It is kept until the thread is closed, by `forgetParts`. */
const partQuery = (threadId: Thread.ThreadId, position: number, path: string) =>
  queryOptions({
    queryKey: [...partsKey(threadId), position, path],
    queryFn: () => ask(loft["threads.content"]({ threadId, position, path })),
    staleTime: ({ state }) => (state.dataUpdatedAt === SEEN ? 0 : Infinity),
    gcTime: Infinity,
    // Until there is a connection again, or its row would stay as it is. What the thread does not show is not there.
    retry: (_failures, error) => !isNotFound(error),
    retryDelay: 1000,
  });

export const forgetParts = (threadId: Thread.ThreadId): void => {
  queryClient.removeQueries({ queryKey: partsKey(threadId) });
};

/** Reads the long text of an item before it is wanted. */
export function readText(threadId: Thread.ThreadId, item: Thread.ItemHead): void {
  if (item.parts.some(({ path }) => path === "/text")) {
    void queryClient.prefetchQuery(partQuery(threadId, item.position, "/text"));
  }
}

const isUnder = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
const partsUnder = (item: Thread.ItemHead, prefix: string) => item.parts.filter(({ path }) => isUnder(path, prefix));

/**
 * An answer was on the page while it was written. What was seen of it stays, or the row would shrink to its beginning for
 * a moment. Even the same beginning and byte count cannot identify the stored answer.
 */
export function keepSaid(threadId: Thread.ThreadId, item: Thread.ItemHead, live: Thread.AssistantItem): void {
  if (item.content._tag !== "Assistant") {
    return;
  }
  const { text, thinking } = item.content;
  const said = [
    { path: "/text", beginning: text, seen: live.text },
    { path: "/thinking", beginning: thinking, seen: live.thinking },
  ];
  for (const { path, beginning, seen } of said) {
    const part = item.parts.find((one) => one.path === path);
    if (part !== undefined && seen.length > beginning.length && seen.startsWith(beginning)) {
      const { queryKey } = partQuery(threadId, item.position, path);
      if (queryClient.getQueryData(queryKey) === undefined) {
        queryClient.setQueryData(queryKey, { mediaType: "text/plain", text: seen }, { updatedAt: SEEN });
      }
    }
  }
}

const filled = (item: Thread.ItemHead, parts: ReadonlyMap<string, Thread.PartContent>): Thread.ItemContent =>
  parts.size === 0 ? item.content : decodeContent(putParts(encodeContent(item.content), parts));

/** The thread whose rows these are. */
export const ThreadIdContext = createContext<Thread.ThreadId | undefined>(undefined);
export function useThreadId(): Thread.ThreadId {
  const id = useContext(ThreadIdContext);
  if (id === undefined) {
    throw new Error("Only rows of a thread have items");
  }
  return id;
}

interface Whole<Content> {
  readonly content: Content;
  /** Some of it is on its way. */
  readonly isPartial: boolean;
}

/** Whether what is under a path has only what its row says. An answer is as it always is. */
const isBriefAt = (item: Thread.ItemHead | undefined, prefix: string): boolean =>
  item?.isBrief === true && !(item.content._tag === "Assistant" && prefix === "/text");

/** An item with what is under a path whole, read once it is wanted; until then it is as the head has it. */
function useWhole(
  threadId: Thread.ThreadId,
  item: Thread.ItemHead | undefined,
  prefix: string,
  isWanted: boolean,
): Whole<Thread.ItemContent | undefined> {
  const isBrief = isBriefAt(item, prefix);
  const position = item?.position;
  // The thread has all of the head then, and only that says what else there is to read.
  useEffect(() => {
    if (isBrief && isWanted && position !== undefined) {
      wantRest(threadId, position);
    }
  }, [threadId, position, isBrief, isWanted]);
  const wanted = useMemo(
    () => (item === undefined || isBrief ? [] : partsUnder(item, prefix)),
    [item, isBrief, prefix],
  );
  const found = useQueries({
    queries: wanted.map(({ path }) => ({
      ...partQuery(threadId, item?.position ?? 0, path),
      enabled: isWanted,
    })),
    combine: (results) => results.map(({ data, dataUpdatedAt }) => ({ data, isAll: dataUpdatedAt !== SEEN })),
  });
  return useMemo(() => {
    const parts = new Map(
      wanted.flatMap(({ path }, index) => {
        const part = found[index]?.data;
        return part === undefined ? [] : [[path, part] as const];
      }),
    );
    return {
      content: item === undefined ? undefined : filled(item, parts),
      // What was only seen while it was written may end anywhere.
      isPartial: isWanted && (isBrief || parts.size < wanted.length || !found.every(({ isAll }) => isAll)),
    };
  }, [item, isBrief, wanted, found, isWanted]);
}

/** All of an item; nothing until it is here. */
export function useWholeItem(
  threadId: Thread.ThreadId,
  item: Thread.ItemHead | undefined,
): Thread.ItemContent | undefined {
  const { content, isPartial } = useWhole(threadId, item, "", true);
  return isPartial ? undefined : content;
}

/** Reads just what is under a path outside of a drawn row. */
export const readWhole = Effect.fnUntraced(function* (
  threadId: Thread.ThreadId,
  given: Thread.ItemHead,
  prefix: string,
) {
  const [head] = isBriefAt(given, prefix)
    ? yield* loft["threads.heads"]({ threadId, positions: [given.position] })
    : [];
  const item = head ?? given;
  const parts = yield* Effect.forEach(
    partsUnder(item, prefix),
    ({ path }) =>
      Effect.map(
        answerOf(() => queryClient.fetchQuery(partQuery(threadId, item.position, path))),
        (part) => [path, part] as const,
      ),
    { concurrency: "unbounded" },
  );
  return filled(item, new Map(parts));
});

const wholeOf = (threadId: Thread.ThreadId, given: Thread.ItemHead, prefix: string): Promise<Thread.ItemContent> =>
  ask(readWhole(threadId, given, prefix));

/** The text of an item that `pick` finds at a path. */
export interface LongText {
  readonly item: Thread.ItemHead | undefined;
  readonly path: string;
  /** What there is of it here. */
  readonly text: string;
  readonly pick: (content: Thread.ItemContent) => string | undefined;
  /** Where others stand between them there: its parts, each as it is in the item. */
  readonly parts?: (content: Thread.ItemContent) => ReadonlyArray<string>;
}

export const isCut = ({ item, path }: LongText): boolean =>
  item !== undefined && (isBriefAt(item, path) || partsUnder(item, path).length > 0);

export function useLongText({ item, path, text, pick, parts }: LongText, isWanted: boolean) {
  const { content, isPartial } = useWhole(useThreadId(), item, path, isWanted);
  const here = content ?? item?.content;
  return {
    text: (content === undefined ? undefined : pick(content)) ?? text,
    parts: here && parts?.(here),
    isPartial,
  };
}

/** What stood above a message in a service, of which a row has only the first ones if there are many. */
export function useBefore({ item, waits }: Pick<RowOf<"user">, "item" | "waits">, isWanted: boolean) {
  const whole = useWhole(useThreadId(), item, "/before", isWanted);
  const content = whole.content ?? item?.content ?? waits?.content;
  return { before: content?._tag === "User" ? (content.before ?? []) : [], isPartial: whole.isPartial };
}

/** All of it: at once if it is here, as a browser lets a page copy only right after a click. */
export function wholeText(threadId: Thread.ThreadId, long: LongText): string | Promise<string> {
  const { item, path, text, pick } = long;
  return item === undefined || !isCut(long)
    ? text
    : wholeOf(threadId, item, path).then((content) => pick(content) ?? text);
}

const saidText = (content: Thread.ItemContent) => ("text" in content ? content.text : undefined);
const inParts = (item: Thread.ItemHead | undefined, text: string, parts: NonNullable<LongText["parts"]>): LongText => ({
  item,
  path: "/text",
  text,
  pick: (content) => parts(content).join("\n\n"),
  parts,
});
/** The text that is all that somebody said, but for what stands with the questions of other agents. */
export const textOf = (item: Thread.ItemHead | undefined, text: string, told?: ReadonlyArray<string>): LongText =>
  told === undefined
    ? { item, path: "/text", text, pick: saidText }
    : inParts(item, text, (content) => partsBeside(saidText(content) ?? "", told));
/** What one of those was told. */
export const answerTo = ({ item, text, name }: AgentAnswer): LongText =>
  inParts(item, text, (content) =>
    content._tag === "Assistant"
      ? partsFor(content.text, name, { isWhole: content.stopped !== true && content.error === null })
      : [],
  );

/** All that an answer says, of which each part may be long. */
export function wholeAnswer(threadId: Thread.ThreadId, answer: ReadonlyArray<Said>): string | Promise<string> {
  const texts = answer.map(({ item, text, told }) => wholeText(threadId, textOf(item, text, told)));
  const here = texts.filter((text) => typeof text === "string");
  return here.length === texts.length
    ? here.join("\n\n")
    : Promise.all(texts.map((text) => Promise.resolve(text))).then((all) => all.join("\n\n"));
}

const pathOf = ({ content }: Work) => (content._tag === "Thought" ? "/thinking" : `/toolCalls/${content.index ?? 0}`);

/** A thought or a call, with the parts that there are of what the agent asked and what the answer was. */
function withParts(work: Work, asked: Thread.ItemContent | undefined, answered: Thread.ItemContent | undefined): Work {
  const { content } = work;
  if (asked?._tag !== "Assistant") {
    return work;
  }
  if (content._tag === "Thought") {
    return { ...work, content: { ...content, text: asked.thinking } };
  }
  const result =
    answered?._tag === "ToolResult" ? answered : answered?._tag === "Outcome" ? resultOfLeft(answered) : content.result;
  return {
    ...work,
    content: {
      ...content,
      call: asked.toolCalls[content.index ?? 0] ?? content.call,
      result,
      calls: result?.calls ?? content.calls,
    },
  };
}

export function useWholeWork(work: Work, isWanted: boolean): { readonly work: Work; readonly isPartial: boolean } {
  const threadId = useThreadId();
  const asked = useWhole(threadId, work.item, pathOf(work), isWanted);
  const answered = useWhole(threadId, work.content._tag === "Call" ? work.content.answer : undefined, "", isWanted);
  // Without its text a result reads as if there was none.
  const isToCome = work.content._tag === "Call" && work.content.answer?.isBrief === true;
  const whole = useMemo(() => {
    const known = withParts(work, asked.content, answered.content);
    return isToCome && known.content._tag === "Call"
      ? { ...known, content: { ...known.content, result: undefined } }
      : known;
  }, [work, asked.content, answered.content, isToCome]);
  return { work: whole, isPartial: asked.isPartial || answered.isPartial };
}

export const isCutWork = (work: Work): boolean =>
  (work.item !== undefined && (work.item.isBrief === true || partsUnder(work.item, pathOf(work)).length > 0)) ||
  (work.content._tag === "Call" &&
    (work.content.answer?.isBrief === true || (work.content.answer?.parts.length ?? 0) > 0));

export function wholeWork(threadId: Thread.ThreadId, work: Work): Promise<Work> {
  const answer = work.content._tag === "Call" ? work.content.answer : undefined;
  return Promise.all([
    work.item === undefined ? undefined : wholeOf(threadId, work.item, pathOf(work)),
    answer === undefined ? undefined : wholeOf(threadId, answer, ""),
  ]).then(([asked, answered]) => withParts(work, asked, answered));
}
