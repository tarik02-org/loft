import type { Citation, Step } from "@loft/domain/Citation";
import { renderMention, replaceAllMentions, replaceMentions } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { parseFileId } from "@loft/domain/FilePlace";
import { fragmentId, parseFragmentId } from "@loft/domain/Reference";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { CutPart, Happening, Item, ItemContent, Live, ToolResultItem, UserItem } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";

// What programs outside are told of a thread that they reach: what was said there, and what goes on, by name. What
// agents gave to tools and got from them, what others sent, and what a person sent beside their words may be from
// anywhere, and is not told. It is written down here field by field, so that one that is added is not told either.

/** In the place of a title, and of the thread that has it. */
const BEYOND = "A thread out of reach";
const NOWHERE = ThreadId.make("out-of-reach");
/** In the place of a link to a project, or to its files. */
const PROJECT_BEYOND = renderMention({ kind: "project", id: "out-of-reach", label: "A project out of reach" });

type IsKnown = (id: ThreadId) => boolean;
/** What is in reach of what an item speaks of. */
interface Reach {
  readonly thread: IsKnown;
  readonly project: (id: ProjectId) => boolean;
}
/** The same items as somebody with limits is told them, in the same order: `items` of `threads/within.ts`. */
export type Telling = (items: ReadonlyArray<Item>) => Effect.Effect<ReadonlyArray<Item>>;

const threadOf = ({ id }: Pick<Citation | Step, "id">) => parseFragmentId(id)?.threadId;
const threadIn = ({ plugin, kind, id }: Mention): ThreadId | undefined =>
  plugin !== undefined
    ? undefined
    : kind === "thread"
      ? ThreadId.make(id)
      : kind === "message"
        ? threadOf({ id })
        : undefined;
const projectIn = ({ plugin, kind, id }: Mention): ProjectId | undefined =>
  plugin !== undefined
    ? undefined
    : kind === "project" || kind === "files"
      ? ProjectId.make(id)
      : kind === "file"
        ? parseFileId(id)?.projectId
        : undefined;
const allIn = <Id>(text: string, idIn: (mention: Mention) => Id | undefined): ReadonlyArray<Id> => {
  const found: Array<Id> = [];
  replaceMentions(text, (mention, link) => {
    const id = idIn(mention);
    if (id !== undefined) {
      found.push(id);
    }
    return link;
  });
  return found;
};

/** Of an item, what may link to something: a message, an answer, what a subagent reported, or a summary of all that. */
export function linkingText(content: ItemContent): string {
  if (content._tag === "Compaction") {
    return content.summary;
  }
  return content._tag === "User" || content._tag === "Assistant" || content._tag === "Report" ? content.text : "";
}

/** The projects that an item links to. */
export const projectsBeside = (content: ItemContent): ReadonlyArray<ProjectId> =>
  allIn(linkingText(content), projectIn);

/** What an item quotes. */
export const citationsIn = (content: ItemContent): ReadonlyArray<Citation> =>
  (content._tag === "User" || content._tag === "Assistant" || content._tag === "Report"
    ? content.citations
    : undefined) ?? [];

/** The threads that an item speaks of beside its own. */
export function threadsBeside(content: ItemContent): ReadonlyArray<ThreadId> {
  const linked = allIn(linkingText(content), threadIn);
  const citations = citationsIn(content);
  const places = [...citations, ...citations.flatMap(({ way = [] }) => way)];
  const from =
    content._tag === "Report" ? content.threadId : content._tag === "User" ? content.by?.threadId : undefined;
  return [...(from === undefined ? [] : [from]), ...places.flatMap((place) => threadOf(place) ?? []), ...linked];
}

/** The steps in reach of a way that words had, and nothing of the others, not even that they were. */
export const wayWithin = (way: ReadonlyArray<Step>, isKnown: IsKnown): ReadonlyArray<Step> =>
  way.filter((step) => {
    const id = threadOf(step);
    return id !== undefined && isKnown(id);
  });

/** The place of words, without the thread that it is in if that is out of reach. */
const placeWithin = (id: string, isKnown: IsKnown): string => {
  const place = parseFragmentId(id);
  return place === undefined || isKnown(place.threadId) ? id : fragmentId({ ...place, threadId: NOWHERE });
};

/** Words that were handed on stand in the thread, for all who may read it. Where they are from is that place's. */
function citationWithin({ id, words, who, at, thread, way, files, spokenOf }: Citation, isKnown: IsKnown): Citation {
  const place = placeWithin(id, isKnown);
  const isNear = place === id && wayWithin(way ?? [], isKnown).length === (way ?? []).length;
  // Which of the words are the title of a capture is said in any case, as those are nobody's here.
  const named = spokenOf?.filter(({ kind }) => isNear || kind === "capture") ?? [];
  return {
    id: place,
    words,
    who,
    at,
    // Without a title it is of the thread itself.
    thread: thread === null || place === id ? thread : BEYOND,
    ...(way === undefined ? {} : { way: wayWithin(way, isKnown) }),
    ...(files === undefined || !isNear ? {} : { files }),
    ...(named.length === 0 ? {} : { spokenOf: named }),
  };
}

const quotedWithin = (citations: ReadonlyArray<Citation> | undefined, isKnown: IsKnown) =>
  citations === undefined ? {} : { citations: citations.map((one) => citationWithin(one, isKnown)) };

/** The title of a capture is of what was captured, which is not told. */
const withoutTitles = (text: string): string =>
  replaceAllMentions(text, (mention, link) =>
    mention.plugin === undefined && mention.kind === "capture" ? renderMention({ ...mention, label: "Capture" }) : link,
  );

const textWithin = (text: string, { thread: isKnown, project: isProjectKnown }: Reach): string =>
  replaceMentions(withoutTitles(text), (mention, link) => {
    const thread = threadIn(mention);
    if (thread === undefined || isKnown(thread)) {
      const project = projectIn(mention);
      return project === undefined || isProjectKnown(project) ? link : PROJECT_BEYOND;
    }
    return mention.kind === "message"
      ? renderMention({ ...mention, id: placeWithin(mention.id, isKnown) })
      : // The app writes the title of a thread there.
        renderMention({ ...mention, id: NOWHERE, label: BEYOND });
  });

/** Keep a thread's own files and tool calls, but not the titles and links of other work. */
export function mentionsWithin(content: ItemContent, reach: Reach): ItemContent {
  switch (content._tag) {
    case "User": {
      const { by, text, citations } = content;
      return {
        ...content,
        text: textWithin(text, reach),
        ...(by === undefined || reach.thread(by.threadId) ? {} : { by: { ...by, threadId: NOWHERE, title: BEYOND } }),
        ...quotedWithin(citations, reach.thread),
      };
    }
    case "Report": {
      const { project, ...rest } = content;
      return {
        ...rest,
        text: textWithin(content.text, reach),
        ...(reach.thread(content.threadId)
          ? project === undefined
            ? {}
            : { project }
          : { threadId: NOWHERE, title: BEYOND }),
        ...quotedWithin(content.citations, reach.thread),
      };
    }
    case "Assistant":
      return { ...content, text: textWithin(content.text, reach), ...quotedWithin(content.citations, reach.thread) };
    case "Compaction":
      return { ...content, summary: textWithin(content.summary, reach) };
    case "Choice":
    case "Environment":
    case "Failure":
    case "Handover":
    case "Instructions":
    case "Outcome":
    case "Plugin":
    case "Restart":
    case "ToolResult":
    case "Wake":
      return content;
  }
}

const messageWithin = ({ text, from, by, access, citations, attachments }: UserItem, reach: Reach): UserItem => ({
  _tag: "User",
  text: textWithin(text, reach),
  ...(from === undefined ? {} : { from }),
  ...(access === undefined ? {} : { access }),
  ...(attachments === undefined ? {} : { attachments }),
  ...(by === undefined
    ? {}
    : { by: reach.thread(by.threadId) ? by : { threadId: NOWHERE, title: BEYOND, isAwaited: by.isAwaited } }),
  ...quotedWithin(citations, reach.thread),
});

function happeningWithin(happening: Happening): Happening {
  switch (happening._tag) {
    case "Event": {
      const { _tag, server, event, at } = happening;
      return { _tag, server, event, notes: [], at, data: "", cut: true, file: null };
    }
    case "Gap": {
      const { _tag, server, event } = happening;
      return { _tag, server, event, notes: [] };
    }
    case "Ended": {
      const { _tag, server, event } = happening;
      return { _tag, server, event, notes: [], reason: "" };
    }
    case "Emitted": {
      const { _tag, call, at } = happening;
      return { _tag, call, at, text: "" };
    }
    case "Sandbox": {
      const { _tag, at } = happening;
      return { _tag, environment: null, at, text: "" };
    }
  }
}

/** That there was an image, and not which. */
const wordOf = (images: ToolResultItem["images"]) => (images === undefined ? "" : "[Image]");

export function contentWithin(content: ItemContent, reach: Reach): ItemContent {
  switch (content._tag) {
    case "User":
      return messageWithin(content, reach);
    case "Assistant": {
      const { _tag, text, toolCalls, error, limit, stopped, citations } = content;
      return {
        _tag,
        text: textWithin(text, reach),
        thinking: "",
        toolCalls: toolCalls.map(({ callId, name }) => ({ callId, name, arguments: {} })),
        error,
        ...(limit === undefined ? {} : { limit }),
        ...(stopped === undefined ? {} : { stopped }),
        ...quotedWithin(citations, reach.thread),
      };
    }
    case "ToolResult": {
      const { _tag, callId, name, isError, stopped, left, images } = content;
      return {
        _tag,
        callId,
        name,
        text: wordOf(images),
        isError,
        ...(stopped === undefined ? {} : { stopped }),
        ...(left === undefined ? {} : { left }),
      };
    }
    case "Report": {
      const { _tag, threadId, project, isThread, title, state, text, citations, attachments } = content;
      const isTold = reach.thread(threadId);
      return {
        _tag,
        threadId: isTold ? threadId : NOWHERE,
        ...(isTold && project !== undefined ? { project } : {}),
        ...(isThread === undefined ? {} : { isThread }),
        title: isTold ? title : BEYOND,
        state,
        text: textWithin(text, reach),
        ...(attachments === undefined ? {} : { attachments }),
        ...quotedWithin(citations, reach.thread),
      };
    }
    case "Outcome": {
      const { _tag, callId, call, name, state, images } = content;
      return { _tag, callId, call, name, state, text: wordOf(images) };
    }
    case "Wake":
      return { _tag: "Wake", happenings: content.happenings.map(happeningWithin) };
    case "Restart": {
      const { _tag, calls, after } = content;
      return {
        _tag,
        calls: calls.map(({ name, isError }) => ({ name, isError, text: "" })),
        said: [],
        ...(after === undefined ? {} : { after }),
      };
    }
    case "Compaction": {
      const { _tag, summary, keepsFrom } = content;
      return { _tag, summary: textWithin(summary, reach), ...(keepsFrom === undefined ? {} : { keepsFrom }) };
    }
    case "Choice": {
      const { _tag, engine, model, effort, speed } = content;
      return { _tag, engine, model, effort, ...(speed === undefined ? {} : { speed }) };
    }
    case "Environment": {
      const { _tag, name, attached } = content;
      return { _tag, name, attached };
    }
    case "Handover": {
      const { _tag, engine, because, how, way } = content;
      return { _tag, engine, because, how, way };
    }
    case "Failure": {
      const { _tag, text, limit, isFailover } = content;
      return { _tag, text, ...(limit === undefined ? {} : { limit }), ...(isFailover ? { isFailover } : {}) };
    }
    case "Instructions": {
      const { _tag, cleared } = content;
      return { _tag, text: "", ...(cleared ? { cleared } : {}) };
    }
    case "Plugin": {
      const { _tag, kind, version } = content;
      return { _tag, kind, version, data: null, text: "" };
    }
  }
}

const TEXT = /^\/(?:text|citations\/\d+\/words)$/;
const PLACES: Partial<Record<ItemContent["_tag"], RegExp>> = {
  User: TEXT,
  Assistant: TEXT,
  Report: TEXT,
  Failure: /^\/text$/,
  Compaction: /^\/summary$/,
};
/** Whether a part of an item is told, by its path: each long part is asked for by itself, and so are places of words. */
export const isTold = ({ _tag }: Pick<ItemContent, "_tag">, path: string): boolean => PLACES[_tag]?.test(path) === true;
export const partsWithin = (content: ItemContent, parts: ReadonlyArray<CutPart>): ReadonlyArray<CutPart> =>
  parts.filter(({ path }) => isTold(content, path));

/** The same of what is not over yet. */
export const liveWithin = ({ partial, tools }: Live): Live => ({
  partial:
    partial === null
      ? null
      : {
          _tag: "Assistant",
          text: partial.text,
          thinking: "",
          toolCalls: partial.toolCalls.map(({ callId, name }) => ({ callId, name, arguments: {} })),
          error: partial.error,
        },
  tools: tools.map(({ callId, name, isLeft }) => ({
    callId,
    name,
    output: "",
    calls: [],
    ...(isLeft === undefined ? {} : { isLeft }),
  })),
});
