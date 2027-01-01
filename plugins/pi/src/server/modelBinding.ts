import type {
  AssistantMessage,
  AssistantMessageEvent,
  Context as Asked,
  Message,
  SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { lazyStream } from "@earendil-works/pi-ai/api/lazy";
import type { Provider } from "@earendil-works/pi-ai/models";
import { createModels } from "@earendil-works/pi-ai/models";
import type { Conversation, Harness } from "@earendil-works/pi-durable";
import { imageLimits } from "@earendil-works/pi-durable/tools";
import type { Usage } from "@loft/domain/Engine";
import type { ModelId } from "@loft/domain/Model";
import { partsOf } from "@loft/domain/Model";
import { addUsed } from "@loft/domain/Usage";
import { EngineFailed } from "@loft/engine/Engine";
import type { Aside, SessionSettings } from "@loft/engine/Engine";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import { usedBy, rateFor } from "./events.ts";
import type { Counting, Rate } from "./events.ts";
import { failureOf } from "./limits.ts";
import type { Answered } from "./limits.ts";
import { keptFor, retentionFor } from "./models/keptFor.ts";
import type { Retention } from "./models/keptFor.ts";
import { Models } from "./models/Models.ts";
import { compactionOf, harnessSettings, readPiOptions } from "./options.ts";
import type { PiOptions } from "./options.ts";
import { fromPi } from "./pi.ts";
import type { Steps } from "./steps.ts";
import { placeOf, setApart, textIn } from "./summing.ts";

/** Why a summary is asked for anew. */
const FORGOTTEN = "the provider may have forgotten the conversation by now";

/** How long a request may be on its way, in milliseconds. */
const TIME_TO_ASK = 10_000;

/** A request of Pi for a step of its agent. */
interface Step {
  readonly asking: SimpleStreamOptions | undefined;
  /** When it was sent. */
  readonly at: number;
}

/**
 * What a request is asked with, without what belongs to the step that it was made for: Pi refuses what is heard or changed
 * by a step that is over, and the request fails before it is sent.
 */
const apartFromStep = ({
  onPayload: _changes,
  onResponse: _answers,
  onProviderStreamEvent: _events,
  signal: _stop,
  telemetry: _span,
  ...asking
}: SimpleStreamOptions = {}): SimpleStreamOptions => asking;

const failed = (why: string) => new EngineFailed({ operation: "aside", cause: new Error(why) });

/** The model that a session works with: how it is asked, what that costs, and how the last request was answered. */
export const makeModelBinding = Effect.fnUntraced(function* (
  steps: Pick<Steps, "asking">,
  /** The name of the session, for the log. */
  session: string,
) {
  const source = yield* Models;
  const clock = yield* Clock.Clock;
  const runPromise = Effect.runPromiseWith(yield* Effect.context());
  const models = createModels();
  let model: ReturnType<typeof models.getModel>;
  let options: PiOptions = {};
  let managesRetries = false;
  let retention: Retention | undefined;
  /** The same for what is asked on the side, which is no step of Pi and holds up no rest. */
  const aside = createModels();
  /** With what the last step was asked, and when. By its ID of the session a provider finds what it keeps. */
  let last: Step | undefined;
  const streamSimple = models.streamSimple.bind(models);
  models.streamSimple = (of, context, asking) => {
    // Pi asks for a summary with another text, which nobody is to keep.
    if (asking?.cacheRetention !== "none") {
      last = { asking, at: clock.currentTimeMillisUnsafe() };
    }
    return streamSimple(of, context, asking);
  };
  /** Those whose price is known, by their IDs. */
  const priced = new Map<ModelId, Rate>();
  /** How the last request was answered. It is still the last one when Pi writes down that it failed. */
  let answered: Answered | undefined;

  // Pi records even unsuccessful attempts. Give it only the first stream that starts, or the final refusal.
  const retrying = (provider: Provider): Provider => ({
    ...provider,
    streamSimple: (of, context, asking) => {
      const signal = asking?.signal;
      const ask = () => provider.streamSimple(of, context, asking);
      const request = Effect.gen(function* () {
        for (const delay of [1000, 2000]) {
          const first = yield* Deferred.make<AssistantMessageEvent>();
          const stream = lazyStream(
            of,
            () => Promise.resolve(ask()),
            {
              onEvent: (event) => {
                if (!Deferred.isDoneUnsafe(first)) {
                  Deferred.doneUnsafe(first, Effect.succeed(event));
                }
              },
            },
            signal,
          );
          const event = yield* Deferred.await(first);
          if (
            event.type !== "error" ||
            event.reason !== "error" ||
            event.error.content.length > 0 ||
            !event.error.errorMessage
          ) {
            return stream;
          }

          const failure = failureOf(event.error.errorMessage, answered);
          if (
            failure.failureKind !== "transient" ||
            (failure.retryAfter ?? 0) > 1000 ||
            answered?.headers["x-should-retry"] === "false"
          ) {
            return stream;
          }
          yield* Effect.sleep(delay);
        }
        return ask();
      });
      return lazyStream(of, () => runPromise(request, signal === undefined ? {} : { signal }), undefined, signal);
    },
  });

  /** What summaries took that nobody was told of yet. If the server stops before it is, that is not counted. */
  let summed: Record<string, Usage> = {};
  const pricing = (id: ModelId) => priced.get(id);

  const countSummary = (message: AssistantMessage) => {
    summed = addUsed(summed, usedBy(message, pricing).models);
  };

  /** For how long the provider keeps what the model reads. */
  const keeps = () => (model === undefined ? undefined : keptFor(model, retention));
  /** Whether it still has what a step was asked with then, also once a request has got there. */
  const isWarm = ({ at }: Step) => clock.currentTimeMillisUnsafe() < at + (keeps() ?? 0) - TIME_TO_ASK;
  /**
   * The last step of a session that was opened anew since, as after a restart. Pi asks for a summary with all that it asks
   * for a step, but for what is said here, and an answer has the time of its request.
   */
  const lastIn = (
    messages: ReadonlyArray<Message>,
    { cacheRetention: _retention, maxTokens: _most, ...asking }: SimpleStreamOptions = {},
  ): Step | undefined => {
    const answer = messages.findLast((message) => message.role === "assistant");
    const isOfModel = answer !== undefined && answer.provider === model?.provider && answer.model === model.id;
    return isOfModel
      ? {
          asking: { ...asking, ...(retention === undefined ? {} : { cacheRetention: retention }) },
          at: answer.timestamp,
        }
      : undefined;
  };
  /** Asks the model on the side, just as it was asked last. */
  const askAside = Effect.fnUntraced(function* (
    messages: ReadonlyArray<Message>,
    question: string,
    before: Step | undefined = last,
  ) {
    const asked = model;
    if (asked === undefined || before === undefined) {
      return yield* failed("nothing was asked in this session yet");
    }
    const said = { role: "user", content: question, timestamp: clock.currentTimeMillisUnsafe() } as const;
    return yield* fromPi("aside", ({ abortSignal: signal }) =>
      aside.completeSimple(
        asked,
        { messages: [...messages, said] },
        { ...apartFromStep(before.asking), ...(signal === undefined ? {} : { signal }) },
      ),
    );
  });

  return {
    /** For Pi, which looks one up for each request. */
    models,
    imageLimits: () => imageLimits(model),
    settings: () => harnessSettings(options, retention),
    counting: {
      pricing,
      failing: (error) => ({
        ...failureOf(error, answered),
        ...(managesRetries ? { retriesHandled: true as const } : {}),
      }),
      summed: () => {
        const used = summed;
        summed = {};
        return Object.keys(used).length === 0 ? undefined : { models: used };
      },
    } satisfies Counting,

    keptFor: keeps,

    aside: Effect.fnUntraced(function* (messages: ReadonlyArray<Message>, question: string) {
      const answer = yield* askAside(messages, question);
      if (answer.stopReason === "error" || answer.stopReason === "aborted") {
        return yield* failed(answer.errorMessage ?? "it stopped");
      }
      return { text: textIn(answer.content), used: usedBy(answer, pricing).models } satisfies Aside;
    }),

    /**
     * Has summaries made of what is set apart for that, or by the conversation itself while the provider keeps it, and
     * counts them. Only they are asked for so: answers come as streams.
     */
    setSummariesApart: (harness: Harness, root: Conversation): void => {
      const completeSimple = models.completeSimple.bind(models);
      const inPlace = Effect.fnUntraced(function* (asked: Asked, asking: SimpleStreamOptions | undefined) {
        if (last !== undefined && !isWarm(last)) {
          return yield* failed(FORGOTTEN);
        }
        const place = yield* placeOf(asked, harness, root);
        if (place === undefined) {
          return yield* failed("what is to be summed up was not found in the conversation");
        }
        const before = last ?? lastIn(place.messages, asking);
        if (before === undefined || !isWarm(before)) {
          return yield* failed(before === undefined ? "this model has not answered in it yet" : FORGOTTEN);
        }
        const message = yield* askAside(place.messages, place.question, before);
        countSummary(message);
        if (message.stopReason !== "stop") {
          return yield* failed(message.errorMessage ?? `it ended with ${message.stopReason}`);
        }
        return textIn(message.content).trim() === "" ? yield* failed("the summary was empty") : message;
      });
      /** Nothing if it did not become one: then it is made as if nobody kept anything, which is said, as it costs more. */
      const inPlaceIfKept = (asked: Asked, asking: SimpleStreamOptions | undefined) =>
        keeps() === undefined
          ? Effect.undefined
          : inPlace(asked, asking).pipe(
              Effect.tapError(({ cause }) =>
                Effect.logWarning("A summary is asked for anew, and not read from what the provider keeps", {
                  session,
                  model: model?.id,
                  why: ErrorText.of(cause),
                }),
              ),
              Effect.orElseSucceed(() => undefined),
            );
      models.completeSimple = (summing, asked, asking) => {
        const { signal } = asking ?? {};
        const summary = Effect.gen(function* () {
          const there = yield* inPlaceIfKept(asked, asking);
          if (there !== undefined) {
            return there;
          }
          const apart = yield* setApart(asked, harness, root);
          const message = yield* Effect.promise(() => completeSimple(summing, apart, asking));
          countSummary(message);
          return message;
        });
        return runPromise(summary, signal === undefined ? {} : { signal });
      };
    },

    /** Works as is set from now on. Answers with what Pi is to be told of it. */
    choose: Effect.fnUntraced(function* (settings: SessionSettings) {
      const { model: chosen, effort, maxSteps, instructions } = settings;
      const chosenOptions = yield* readPiOptions(settings.options);
      // When Loft manages recovery, even the last provider in the chain gets its retries from Loft alone.
      managesRetries = settings.managesRetries === true;
      options = managesRetries ? { ...chosenOptions, retries: 0 } : chosenOptions;
      const { window, compaction } = compactionOf(settings, options);
      const found = yield* source.get({
        chosen,
        window,
        options: { ...options, speed: settings.speed },
        onAnswered: (response) => {
          answered = response && { ...response, at: clock.currentTimeMillisUnsafe() };
        },
      });
      const { provider, name: modelId } = partsOf(chosen.id);
      model = found?.model;
      retention = model === undefined ? undefined : retentionFor(model, settings.cache);
      if (found === undefined) {
        // Pi says so then, in the turn that needs it.
        models.deleteProvider(provider);
      } else {
        aside.setProvider(found.provider);
        models.setProvider(steps.asking(managesRetries ? retrying(found.provider) : found.provider));
      }
      const rate = rateFor(chosen.price, settings.speed);
      if (rate === undefined) {
        priced.delete(chosen.id);
      } else {
        priced.set(chosen.id, rate);
      }
      return {
        model: { provider, modelId },
        thinkingLevel: effort,
        instructions,
        maxTurns: maxSteps,
        compaction,
      };
    }),
  };
});
