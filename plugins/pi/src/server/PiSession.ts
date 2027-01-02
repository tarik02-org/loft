import { Harness } from "@earendil-works/pi-durable";
import { fitImages } from "@earendil-works/pi-durable/images/fit";
import { createNodePiImages } from "@earendil-works/pi-durable/images/pi-images/node";
import { EngineFailed, SessionLost } from "@loft/engine/Engine";
import type { EngineSession, NewMessage, OpenOptions, SessionSettings } from "@loft/engine/Engine";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { boundaryOf, liveOf, makeTranslation } from "./events.ts";
import { makeInitialHistory } from "./initialHistory.ts";
import { makeModelBinding } from "./modelBinding.ts";
import { fromPi, toPi } from "./pi.ts";
import { isGivenBack, requestOf } from "./requests.ts";
import { makeSteps } from "./steps.ts";
import { Storages } from "./storage/Storages.ts";
import { makeTelemetry } from "./telemetry.ts";
import { makeToolRegistry, OWN_TOOLS } from "./toolRegistry.ts";
import { imageContent } from "./tools.ts";

/**
 * An agent of Pi and its records, open until the scope closes. What an earlier process left goes on once the session is
 * configured, as the model is not known before.
 */
export const openSession = Effect.fn("PiSession.open")(function* ({
  id,
  from,
  unsure,
  tools,
  toolsets,
  sink,
}: OpenOptions) {
  const storages = yield* Storages;
  const run = toPi(yield* Effect.context());
  const native = from._tag === "Resume" ? from.native : id;
  if (from._tag !== "New" && !(yield* storages.has(from.native))) {
    return yield* new SessionLost({});
  }
  // Then what is interrupted runs again in the next session, and was not stopped by anybody.
  let isOver = false;
  const steps = yield* makeSteps();
  const binding = yield* makeModelBinding(steps, native, sink.waitToRetry);
  const history = yield* makeInitialHistory();
  const translate = makeTranslation(binding.counting);
  const storage = yield* storages.open({
    sessionId: native,
    guard: sink.inTransaction.guard,
    onBroken: () => {
      isOver = true;
    },
    aroundCommit: (batches, commit) =>
      history.isCopying() ? commit : (sink.inTransaction.aroundTurn?.(boundaryOf(batches), commit) ?? commit),
    onCommit: (batches) => {
      if (history.isCopying()) {
        return Effect.void;
      }
      const events = translate(batches);
      return Effect.tap(sink.inTransaction.record(events), () => Effect.sync(() => steps.kept(events)));
    },
  });

  const processor = yield* Effect.promise(() => createNodePiImages());
  const { registry, offer, isOfLoft } = yield* makeToolRegistry({
    tools,
    toolsets,
    steps,
    processor,
    isOver: () => isOver,
  });
  const clock = yield* Clock.Clock;
  const measuring = Effect.runForkWith(yield* Effect.context());
  const telemetry = makeTelemetry({
    now: () => clock.currentTimeMillisUnsafe(),
    measured: (work) => {
      measuring(sink.measured(work));
    },
    ownTools: OWN_TOOLS,
    isOfLoft,
    keptFor: binding.keptFor,
  });
  const harness = yield* Effect.acquireRelease(
    fromPi("open", (context) =>
      Harness.open(
        storage,
        {
          models: binding.models,
          registry,
          telemetry,
          // Asked anew for each request.
          settings: binding.settings,
        },
        context,
      ),
    ),
    (opened) =>
      Effect.suspend(() => {
        isOver = true;
        return Effect.ignore(fromPi("close", (context) => opened.close(context)));
      }),
  );
  const root = yield* fromPi("root", (context) => harness.root(context));

  binding.setSummariesApart(harness, root);
  if (from._tag !== "Resume") {
    yield* history.begin(harness, root, from);
    yield* sink.record([{ _tag: "Opened", native }]);
  }
  /** By what request Pi has a message, or is to be asked for it: it takes none again that it has given back. */
  const requestFor = Effect.fnUntraced(function* (messageId: string) {
    for (let nth = 0; ; nth += 1) {
      const requestId = requestOf(messageId, nth);
      const known = yield* fromPi("submission", (context) => storage.submissionByRequest(root.id, requestId, context));
      if (known === undefined || !isGivenBack(known)) {
        return { requestId, isKnown: known !== undefined };
      }
    }
  });
  // Items are written together with Pi's own records, so none of them is missing here.
  const held = yield* Effect.filter(unsure.messages, (messageId) =>
    Effect.map(requestFor(messageId), ({ isKnown }) => isKnown),
  );

  const watch = yield* Effect.acquireRelease(
    // The acquisition's own signal would end the watch with this fiber's interruption; the release ends it instead.
    Effect.uninterruptible(fromPi("watch", (context) => root.watch(context))),
    (opened) => Effect.ignore(fromPi("unwatch", () => opened.stop())),
  );
  watch.start((call, context) =>
    call.kind === "value" ? run(sink.live(liveOf(call.value.docs["pi.live"])), context) : Promise.resolve(),
  );
  let isResumed = false;

  const session: EngineSession = {
    held: new Set([...held, ...unsure.items]),
    configure: Effect.fnUntraced(function* (settings: SessionSettings) {
      const chosen = yield* binding.choose(settings);
      yield* fromPi("configure", (context) => root.configure(chosen, context));
      if (!isResumed) {
        isResumed = true;
        harness.resume();
      }
      return "now" as const;
    }),
    offer: (wanted) => Effect.sync(() => offer(wanted)),
    submit: Effect.fnUntraced(function* (message: NewMessage) {
      const images = message.images.map(imageContent);
      const fitted = yield* Effect.promise(() => fitImages(images, binding.imageLimits(), processor));
      const notes = fitted.kind === "fitted" ? fitted.notes.map((note) => ({ type: "text" as const, text: note })) : [];
      const content = [
        { type: "text" as const, text: message.text },
        ...(fitted.kind === "fitted" ? fitted.content : images),
        ...notes,
      ];
      const { requestId } = yield* requestFor(message.id);
      yield* fromPi("submit", (context) =>
        root.submit({ type: "input", content, requestId, whenBusy: "steer" }, context),
      );
    }),
    settled: fromPi("idle", (context) => root.waitForIdle(context)),
    stop: Effect.asVoid(fromPi("stop", (context) => root.abort(context))),
    pause: steps.pause,
    compact: Effect.fnUntraced(function* (keep?: string) {
      const task = yield* fromPi("compact", (context) => root.compact(keep, context));
      const { state } = yield* fromPi("compact", (context) => harness.waitForTask(task, context));
      if (state.outcome.status === "failed") {
        return yield* new EngineFailed({ operation: "compact", cause: new Error(state.outcome.error.message) });
      }
      if (state.outcome.status !== "completed") {
        return yield* new EngineFailed({ operation: "compact", cause: new Error("It was stopped") });
      }
      return undefined;
    }),
    aside: (question) =>
      Effect.flatMap(
        fromPi("aside", (context) => root.context(context)),
        ({ messages }) => binding.aside(messages, question),
      ),
  };
  return session;
});
