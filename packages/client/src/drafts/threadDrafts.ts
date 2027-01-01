import { isObject } from "@loft/domain/itemParts";
import type { ProjectId } from "@loft/domain/Project";
import { draftsIn, placeOf, removeDraft } from "@loft/plugin/client/drafts";
import type { ListedStore, ViewAddress, ViewStore } from "@loft/plugin/client/view";
import { draftAt } from "@loft/plugin/host/viewValues";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createStore } from "zustand";
import type { StoreApi } from "zustand";

import { startingHere } from "#/drafts/starting.ts";
import type { Starting } from "#/drafts/starting.ts";
import { StartDraft, startOf } from "#/message/drafts.ts";
import { firstWords } from "#/message/firstWords.ts";
import { nameFrom } from "#/projects/branchFacts.ts";

// A thread that somebody has begun and not sent: its message, and what it is to start with. It is one draft on the
// server, and to the message field it looks like any other store.

/** The kind of these drafts. */
export const THREAD = "thread";
/** By what the message field knows the message, and `startOf` of it what the thread is to start with. */
export const MESSAGE = "message";

/** Its parts are decoded where they are used, so that one of another version does not take the others with it. */
const Content = Schema.Struct({
  /** `null` once all of it was taken out again, for as long as somebody is there. */
  message: Schema.optionalKey(Schema.Json),
  start: Schema.optionalKey(Schema.Json),
  /** Whether it is one more thread in its project, and not to have one of its own inside of that. */
  isBeside: Schema.optionalKey(Schema.Boolean),
  isNewProject: Schema.optionalKey(Schema.Boolean),
});
type Content = typeof Content.Type;

interface Body {
  readonly at: string | null;
  readonly since: number;
  readonly content: Content;
}
/** Where one begins, before anything is written in it. */
export interface Begins {
  readonly at: ProjectId | null;
  readonly isBeside: boolean;
  readonly isNewProject?: boolean | undefined;
}

/** As it is, without a look at what the parts are: they stay the same objects while they are the same. */
const bodyIn = (json: Schema.Json | undefined): Body | undefined => {
  if (json === undefined || !isObject(json)) {
    return undefined;
  }
  const { at, since, content } = json;
  return content !== undefined && isObject(content)
    ? { at: typeof at === "string" ? at : null, since: typeof since === "number" ? since : 0, content }
    : undefined;
};
const startIn = Schema.decodeUnknownOption(StartDraft);
const nameOf = ({ start }: Content): string | undefined =>
  nameFrom(Option.getOrUndefined(startIn(start))?.name ?? "") ?? undefined;
/** Whether there is something that would be missed. What was only chosen is kept for as long as somebody is there. */
const hasWords = ({ content }: Body): boolean => (content.message ?? null) !== null || nameOf(content) !== undefined;

const PARTS = new Map([
  [draftAt(MESSAGE).key, "message"],
  [draftAt(startOf(MESSAGE)).key, "start"],
] as const);

function makeParts(store: ListedStore, id: string, { at: begins, isBeside, isNewProject }: Begins): ViewStore {
  const at = placeOf(THREAD, id);
  const nothing: Body = {
    at: begins,
    since: 0,
    content: isBeside ? { isBeside } : isNewProject ? { isNewProject } : {},
  };
  const partOf = ({ key }: ViewAddress, body = nothing): Schema.Json | undefined => {
    const part = PARTS.get(key);
    return part === undefined ? undefined : (body.content[part] ?? undefined);
  };
  return {
    latest: (address) => partOf(address, bodyIn(store.latest(at))),
    shown: (address) => partOf(address, bodyIn(store.shown(at))),
    set: ({ key }, value) => {
      const part = PARTS.get(key);
      if (part === undefined) {
        return;
      }
      const kept = bodyIn(store.latest(at));
      const before = kept ?? nothing;
      const { [part]: _before, ...others } = before.content;
      // Its row stays while the person is there and writes something else.
      const now = value ?? (part === "message" && before.content.message !== undefined ? null : undefined);
      const content: Content = now === undefined ? others : { ...others, [part]: now };
      const place = part === "start" && !isBeside ? Option.getOrUndefined(startIn(value))?.equipment : undefined;
      const body: Body = {
        at: place === undefined || place === null ? before.at : place.parentId,
        since: kept?.since ?? Date.now(),
        content,
      };
      store.set(at, content.message === undefined && content.start === undefined ? undefined : { ...body });
    },
    subscribe: (_address, onChange, options) => store.subscribe(at, onChange, options),
    hold: store.hold,
  };
}

const messages = new WeakMap<ListedStore, Map<string, ViewStore>>();
/** One by its ID, as a store of its message. It is the same store each time, by which files find their way to it. */
export function threadDraft(store: ListedStore, id: string, begins: Begins): ViewStore {
  const all = messages.get(store) ?? new Map<string, ViewStore>();
  messages.set(store, all);
  const parts = all.get(id) ?? makeParts(store, id, begins);
  all.set(id, parts);
  return parts;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * For when somebody goes away from one: nothing is left of it if there is nothing in it. So it is with those that were
 * only begun long ago, as nobody goes away from one whose page is closed.
 */
export function leaveThreadDraft(store: ListedStore, id: string): void {
  const long = Date.now() - DAY;
  for (const one of draftsIn(store.all(), THREAD, Content)) {
    const at = placeOf(THREAD, one.id);
    const body = bodyIn(store.latest(at));
    const isLeft = one.id === id || (body?.since ?? 0) < long;
    if (isLeft && body !== undefined && !hasWords(body) && !startingHere.getState().has(one.id)) {
      store.set(at, undefined);
    }
  }
}

export const removeThreadDraft = (store: ListedStore, id: string): (() => void) =>
  removeDraft(store, { kind: THREAD, id });

/** One as lists show it. */
export interface BegunThread {
  readonly id: string;
  /** The project that it is for. It may be gone, and the draft is at the top then. */
  readonly at: string | null;
  readonly isBeside: boolean;
  readonly isNewProject?: boolean | undefined;
  /** What it is known by; empty if nothing is left in it. */
  readonly title: string;
  /** How its message begins. */
  readonly words: string;
  /** What its project is to be called, if somebody has said that. */
  readonly name: string | undefined;
  /** Whether nothing is left in it. Its row is only for who is still there. */
  readonly isEmpty: boolean;
  readonly isStarting: boolean;
  readonly isStarted: boolean;
}

const listed = (all: ReadonlyMap<string, Schema.Json>, starting: ReadonlyMap<string, Starting>) =>
  draftsIn(all, THREAD, Content).flatMap(({ id, at, content }): ReadonlyArray<BegunThread> => {
    const name = nameOf(content);
    const under = starting.get(id);
    if (content.message === undefined && name === undefined && under === undefined) {
      // Nothing was ever written in it, and what is only chosen is nothing to go back to.
      return [];
    }
    const words = under?.title ?? firstWords(content.message);
    return [
      {
        id,
        at,
        isBeside: content.isBeside === true,
        isNewProject: content.isNewProject,
        title: name ?? words,
        words,
        name,
        isEmpty: words === "" && name === undefined,
        isStarting: under?.isStarted === false,
        isStarted: under?.isStarted === true,
      },
    ];
  });

const lists = new WeakMap<ListedStore, StoreApi<ReadonlyArray<BegunThread>>>();
/** All of them, the last one to be begun first. Each stays the same object while its row does, however much is typed. */
export function threadDraftsOf(store: ListedStore): StoreApi<ReadonlyArray<BegunThread>> {
  const known = lists.get(store);
  if (known !== undefined) {
    return known;
  }
  const list = createStore<ReadonlyArray<BegunThread>>(() => listed(store.all(), startingHere.getState()));
  const read = () => {
    const before = list.getState();
    const byId = new Map(before.map((one) => [one.id, one]));
    const now = listed(store.all(), startingHere.getState()).map((one) => {
      const old = byId.get(one.id);
      return old !== undefined && Equal.equals(old, one) ? old : one;
    });
    if (now.length !== before.length || now.some((one, index) => one !== before[index])) {
      list.setState(now, true);
    }
  };
  // For as long as the store is there, which is as long as the app is.
  store.onAny(read);
  startingHere.subscribe(read);
  lists.set(store, list);
  return list;
}
