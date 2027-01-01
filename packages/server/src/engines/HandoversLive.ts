import { ask } from "@loft/database/Store";
import type { UsageByModel } from "@loft/domain/Engine";
import { AUTOMATIC, RECORD, RETURN } from "@loft/domain/Handover";
import type { HandoverOption } from "@loft/domain/Handover";
import { callCost, roomOf } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { tokensIn } from "@loft/domain/ThreadContext";
import { HOME } from "@loft/domain/WorkspaceFile";
import type { Conversation, HandoverStrategy, Takes } from "@loft/plugin/server/Handover";
import { ModelFailed } from "@loft/plugin/server/Models";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { Attachments } from "../files/Attachments.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { keep, MAX_KEPT, plainName, sizeOf } from "../files/keeping.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { History } from "../history/History.ts";
import { SessionStore } from "../history/SessionStore.ts";
import { SessionStoreLive } from "../history/SessionStoreLive.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { boundaryOf } from "../history/render/message.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Projects } from "../projects/Projects.ts";
import { Engines } from "./Engines.ts";
import { Handovers } from "./Handovers.ts";
import type { Handed, Need } from "./Handovers.ts";
import { firstRequest, fitRecordInBytes, recordOf, shrinkHandoverInBytes, utf8Bytes } from "./handoverRecord.ts";
import { byRecord, byReturn, recordRoom } from "./handoverWays.ts";

/** In characters. A person who switches in a thread as short as this is told nothing, as it hardly costs anything. */
const SHORT = 8000;
/**
 * Maximum UTF-8 bytes kept inline for a handover record. Harnesses truncate oversized prompts from the end, which would
 * drop the recent tail and the waking message; larger records are written whole to workspace with a compact inline tail.
 */
const INLINE_RECORD_BYTES = 24 * 1024;
const PATIENCE = Duration.minutes(3);
const NOTHING_USED: UsageByModel = {};

/** A way that can be done, with what it takes. */
interface Able {
  readonly id: string;
  readonly strategy: HandoverStrategy<Conversation>;
  readonly options: Schema.Json;
  readonly takes: Takes;
}

/** What it costs, if all prices are known. A conversation in a new session is in no cache. */
const costOf = ({ reads, asks = [] }: Takes, target: Model | undefined, models: ReadonlyArray<Model>): number | null =>
  [
    { model: target, input: reads, output: 0 },
    ...asks.map(({ model, ...tokens }) => ({ ...tokens, model: models.find(({ id }) => id === model) })),
  ].reduce((sum: number | null, { model, input, output }) => {
    const price = model?.facts.price ?? null;
    return sum === null || price === null
      ? null
      : sum + callCost({ input, output, cacheRead: 0, cacheWrite: 0 }, price);
  }, 0);

export const makeHandovers = Effect.fn("makeHandovers")(function* () {
  const store = yield* SessionStore;
  const attachments = yield* Attachments;
  const threads = yield* ThreadStore;
  const engines = yield* Engines;
  const history = yield* History;
  const projects = yield* Projects;
  const workspaceFiles = yield* WorkspaceFiles;
  const { readingOf } = (yield* PluginRegistry).kinds;
  const random = yield* SecureRandom.SecureRandom;
  const ways = new Map<string, HandoverStrategy<Conversation>>([
    [RETURN, byReturn],
    [RECORD, byRecord],
  ]);

  /** All that a way needs to know. */
  const requestOf = Effect.fnUntraced(function* (
    { id: threadId, projectId, title, model }: Handed,
    { engine, harness, branchId }: Need,
    models: ReadonlyArray<Model>,
  ) {
    const items = yield* history.itemsAfter(threadId, 0);
    const target = models.find((one) => one.id === model && one.engine === engine.id);
    const room = target === undefined ? null : roomOf(target.facts);
    const paths = pathsOf(yield* attachments.list(projectId));
    const first = firstRequest(items);
    const boundary = boundaryOf(yield* random.uuidV4());
    const sessions = yield* ask(store.resumable(branchId, { engine: engine.id, harness }));
    const recordedByText = new Map<
      string,
      {
        readonly items: ReadonlyArray<Thread.Item>;
        readonly withFirst: boolean;
        readonly about?: string | undefined;
      }
    >();
    const request: Conversation = {
      threadId,
      projectId,
      title,
      target: { engine: engine.id, model, room },
      items,
      sessions: sessions.map(({ id, seen, told, context }) => ({
        id,
        context,
        // What plugins put there while it was at work it may not have been told of.
        missed: items.filter(({ position, content }) => position > (content._tag === "Plugin" ? told : seen)),
      })),
      recordOf: (some, { withFirst = true, ...asked } = {}) => {
        const result = recordOf(
          some,
          { readingOf, paths, boundary, first: withFirst ? first : undefined },
          { characters: recordRoom(room), ...asked },
        );
        if (result !== undefined) {
          recordedByText.set(result.text, { items: some, withFirst, about: asked.about });
        }
        return result;
      },
    };
    return { request, target, room, reading: { readingOf, paths, boundary, first }, recordedByText };
  });

  const saveFullRecord = Effect.fnUntraced(function* (
    projectId: Project.ProjectId,
    fileName: string,
    fullText: string,
  ) {
    const whole = new TextEncoder().encode(fullText);
    const kept = whole.length <= MAX_KEPT ? whole : whole.subarray(-MAX_KEPT);
    const path = `${HOME}/handoff/${fileName}`;
    const place = yield* keep(projectId, path, kept).pipe(Effect.provideService(WorkspaceFiles, workspaceFiles));
    const what =
      kept.length === whole.length ? "The full handover record" : `The last ${sizeOf(kept)} of the handover record`;
    return `${what} (${sizeOf(kept)}) is ${place}: read or search it there if you need earlier details.`;
  });

  /** A preset can enforce a way, its options, or both. */
  const saidFor = Effect.fnUntraced(function* ({ id, projectId }: Handed) {
    const { settings } = yield* Effect.orDie(projects.equipped(projectId));
    const thread = yield* ask(threads.setup(id));
    const said = thread?.handover ?? null;
    const enforced = settings.handover?.source.enforced ? settings.handover.value : undefined;

    return {
      said: enforced === undefined ? said : null,
      wanted: enforced ?? said ?? thread?.setup?.handover ?? settings.handover?.value ?? AUTOMATIC,
      optionsOf: (way: string): Schema.Json => {
        const options = settings.handoverOptions.get(way);
        if (options?.source.enforced) {
          return options.value;
        }
        return (way === said ? thread?.handoverOptions : null) ?? options?.value ?? {};
      },
    };
  });

  /** One that breaks as it looks what it would take cannot be done. */
  const able = Effect.fnUntraced(function* (id: string, request: Conversation, options: Schema.Json) {
    const strategy = ways.get(id);
    const takes =
      strategy === undefined
        ? undefined
        : yield* Effect.suspend(() => strategy.takes(request, options)).pipe(
            Effect.catchDefect((cause) =>
              Effect.as(Effect.logError("A way to hand over broke", { way: id, cause }), undefined),
            ),
          );
    return strategy === undefined || takes === undefined
      ? undefined
      : ({ id, strategy, options, takes } satisfies Able);
  });

  /**
   * The way that is taken: the one that was said, if it is there and can be done. Otherwise back to the old session, or
   * else the record: neither asks a model.
   */
  const choose = Effect.fnUntraced(function* (
    { wanted, optionsOf }: Effect.Success<ReturnType<typeof saidFor>>,
    request: Conversation,
  ) {
    for (const id of wanted === AUTOMATIC ? [RETURN, RECORD] : [wanted, RETURN, RECORD]) {
      const found = yield* able(id, request, optionsOf(id));
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  });

  return Handovers.of({
    register: (id, strategy) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          ways.set(id, strategy);
        }),
        () => Effect.sync(() => ways.delete(id)),
      ),
    ways: Effect.sync(() => [...ways].map(([id, { name }]) => ({ id, name }))),
    preview: Effect.fn("Handovers.preview")(function* (thread, need) {
      const models = yield* engines.models;
      const { request, target, room, reading } = yield* requestOf(thread, need, models);
      const whole = request.recordOf(request.items);
      if (whole === undefined || (whole.isWhole && whole.text.length <= SHORT)) {
        return null;
      }
      const compactPreview =
        utf8Bytes(whole.text) > INLINE_RECORD_BYTES
          ? fitRecordInBytes(request.items, reading, {
              characters: recordRoom(room),
              maxBytes: INLINE_RECORD_BYTES,
            })
          : undefined;
      const said = yield* saidFor(thread);
      const chosen = yield* choose(said, request);
      const all = yield* Effect.forEach([...ways.keys()], (id) => able(id, request, said.optionsOf(id)));
      const options = all.flatMap((one): ReadonlyArray<HandoverOption> => {
        if (one === undefined) {
          return [];
        }
        const takes =
          one.id === RECORD && compactPreview !== undefined
            ? {
                ...one.takes,
                reads: tokensIn(compactPreview.text),
                details: { isWhole: false },
              }
            : one.takes;
        const { reads, asks = [], details } = takes;
        return [
          {
            id: one.id,
            name: one.strategy.name,
            tokens: asks.reduce((sum, { input, output }) => sum + input + output, reads),
            cost: costOf(takes, target, models),
            options: one.options,
            ...(details === undefined ? {} : { details }),
          },
        ];
      });
      return {
        engine: need.engine.name,
        because: need.because,
        from: need.from ?? null,
        upTo: request.items.at(-1)?.position ?? 0,
        options,
        way: chosen?.id ?? RECORD,
        said: said.said,
        missing: said.wanted === AUTOMATIC || ways.has(said.wanted) ? null : said.wanted,
      };
    }),
    make: Effect.fn("Handovers.make")(function* (thread, need, showing) {
      const { request, room, reading, recordedByText } = yield* requestOf(thread, need, yield* engines.models);
      const chosen = yield* choose(yield* saidFor(thread), request);
      if (chosen === undefined) {
        return undefined;
      }
      const { id, strategy, options, takes } = chosen;
      const making = Effect.suspend(() => strategy.make(request, options)).pipe(
        Effect.timeoutOption(PATIENCE),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(new ModelFailed({ model: null, detail: "it took too long", used: NOTHING_USED })),
            onSome: Effect.succeed,
          }),
        ),
        Effect.catchDefect((cause) =>
          Effect.andThen(
            Effect.logError("A way to hand over broke", { way: id, cause }),
            Effect.fail(new ModelFailed({ model: null, detail: "it broke", used: NOTHING_USED })),
          ),
        ),
      );
      const { asks = [], details } = takes;
      const shown =
        asks.length === 0
          ? making
          : Effect.acquireUseRelease(
              Effect.flatMap(Clock.currentTimeMillis, (since) =>
                showing({
                  engine: need.engine.name,
                  how: strategy.name,
                  way: id,
                  since,
                  ...(need.from === undefined ? {} : { from: need.from.name }),
                  ...(details === undefined ? {} : { details }),
                }),
              ),
              () => making,
              () => showing(undefined),
            );
      const made = yield* shown.pipe(
        Effect.map((beginning) => ({
          beginning,
          way: { id, name: strategy.name },
          instead: undefined,
          why: undefined,
          used: beginning.used ?? NOTHING_USED,
        })),
        Effect.catchTag("ModelFailed", (error) =>
          Effect.gen(function* () {
            yield* Effect.logWarning("A conversation is handed over as a record instead", { way: id, error });
            // It asks nobody, so it does not fail.
            const beginning = yield* Effect.orDie(byRecord.make(request, {}));
            return {
              beginning,
              way: { id: RECORD, name: byRecord.name },
              instead: strategy.name,
              why: error.detail,
              used: error.used,
            };
          }),
        ),
      );
      const upTo = request.items.at(-1)?.position ?? 0;
      const compactRecord = Effect.fnUntraced(function* (text: string, fileName: string) {
        const direct = recordedByText.get(text);
        const embedded =
          direct !== undefined
            ? undefined
            : [...recordedByText.entries()].find(([recordedText]) => text.includes(recordedText));
        const source = direct ?? embedded?.[1];
        const readingOfSource =
          source === undefined
            ? undefined
            : {
                readingOf: reading.readingOf,
                paths: reading.paths,
                boundary: reading.boundary,
                first: source.withFirst ? reading.first : undefined,
              };
        const fullText =
          direct === undefined || readingOfSource === undefined
            ? text
            : (recordOf(direct.items, readingOfSource, {
                characters: Infinity,
                ...(direct.about === undefined ? {} : { about: direct.about }),
              })?.text ?? text);
        const keptAt = yield* saveFullRecord(thread.projectId, fileName, fullText);
        if (source === undefined || readingOfSource === undefined) {
          return shrinkHandoverInBytes(text, INLINE_RECORD_BYTES, keptAt);
        }
        if (embedded !== undefined) {
          const [recordedText] = embedded;
          const wrapperBytes = utf8Bytes(text) - utf8Bytes(recordedText);
          const nestedBudget = INLINE_RECORD_BYTES - wrapperBytes;
          if (nestedBudget >= 1024) {
            const nested = fitRecordInBytes(source.items, readingOfSource, {
              characters: recordRoom(room),
              maxBytes: nestedBudget,
              keptAt,
              ...(source.about === undefined ? {} : { about: source.about }),
            });
            if (nested !== undefined) {
              const wrapped = text.replace(recordedText, () => nested.text);
              if (utf8Bytes(wrapped) <= INLINE_RECORD_BYTES) {
                return wrapped;
              }
            }
          }
          return shrinkHandoverInBytes(text, INLINE_RECORD_BYTES, keptAt);
        }
        return (
          fitRecordInBytes(source.items, readingOfSource, {
            characters: recordRoom(room),
            maxBytes: INLINE_RECORD_BYTES,
            keptAt,
            ...(source.about === undefined ? {} : { about: source.about }),
          })?.text ?? shrinkHandoverInBytes(text, INLINE_RECORD_BYTES, keptAt)
        );
      });

      const { beginning } = made;
      if (beginning._tag === "Text" && utf8Bytes(beginning.text) > INLINE_RECORD_BYTES) {
        const inlineText = yield* compactRecord(beginning.text, `${plainName(thread.id)}-${upTo}.md`);
        return {
          ...made,
          beginning: {
            ...beginning,
            text: inlineText,
            ...(made.way.id === RECORD ? { details: { isWhole: false } } : {}),
          },
          upTo,
        };
      }
      if (
        beginning._tag === "Return" &&
        beginning.missed !== undefined &&
        utf8Bytes(beginning.missed) > INLINE_RECORD_BYTES
      ) {
        const inlineMissed = yield* compactRecord(
          beginning.missed,
          `${plainName(thread.id)}-${plainName(beginning.sessionId)}-${upTo}-missed.md`,
        );
        return { ...made, beginning: { ...beginning, missed: inlineMissed }, upTo };
      }
      return { ...made, upTo };
    }),
  });
});

export const HandoversLive = Layer.effect(Handovers, makeHandovers()).pipe(
  Layer.provide(Layer.merge(ThreadStoreLive, SessionStoreLive)),
);
