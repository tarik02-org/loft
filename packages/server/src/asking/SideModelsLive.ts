import { priceAt, speedFor } from "@loft/domain/Model";
import { asked, makeAtomically, orDieAway } from "@loft/database/Store";
import type { UsageByModel } from "@loft/domain/Engine";
import type { ModelId } from "@loft/domain/Model";
import type { ModelTask } from "@loft/domain/ModelTask";
import { everywhere, modelOption } from "@loft/domain/Settings";
import { addUsed } from "@loft/domain/Usage";
import type { ProjectId } from "@loft/domain/Project";
import type { EngineEvent, EngineQuestion } from "@loft/engine/Engine";
import { ModelFailed } from "@loft/plugin/server/Models";
import type { Answer, Asker, Question, TextQuestion } from "@loft/plugin/server/Models";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { Catalog } from "../catalog/Catalog.ts";
import { SessionStore } from "../history/SessionStore.ts";
import { SessionStoreLive } from "../history/SessionStoreLive.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";
import { Engines } from "../engines/Engines.ts";
import { cheapestOf } from "./cheapestOf.ts";
import { objectsIn } from "./objectsIn.ts";
import { plainText, withoutThought } from "./plainText.ts";
import { SideModels } from "./SideModels.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** So often a model is asked for an answer that can be used. */
const MOST_TRIES = 3;
/** In characters, of what was wrong with an answer. */
const LONGEST_PROBLEM = 300;

/** What is asked of a model in one try. */
interface Trying extends Question {
  readonly schema?: EngineQuestion["schema"];
}

export const makeSideModels = Effect.fn("makeSideModels")(function* () {
  const sessions = yield* SessionStore;
  const store = yield* ThreadStore;
  const atomically = yield* makeAtomically();
  const engines = yield* Engines;
  const projects = yield* Projects;
  const profiles = yield* Profiles;
  const catalog = yield* Catalog;
  const spendings = (yield* PluginRegistry).spendings;

  /** Where it belongs, and for the day, also if nothing comes of it. */
  const countFor = Effect.fnUntraced(
    function* (of: Asker, used: UsageByModel) {
      if (Object.keys(used).length === 0) {
        return;
      }
      if (of === null || "projectId" in of) {
        yield* spendings.used({ threadId: null, projectId: of?.projectId ?? null, models: used });
        return;
      }
      const { threadId } = of;
      const projectId = yield* store.addSideUse(threadId, used);
      yield* projectId === undefined ? Effect.void : spendings.used({ threadId, projectId, models: used });
    },
    atomically,
    orDieAway,
  );

  /** What holds for whoever asks, and the model of the thread if it is one; nothing if that is gone. */
  const placeOf = Effect.fnUntraced(function* (of: Asker) {
    if (of === null) {
      return { settings: everywhere(yield* catalog.defaults) };
    }
    const thread = "threadId" in of ? yield* orDieAway(asked(store.meta(of.threadId))) : undefined;
    const projectId = "projectId" in of ? of.projectId : thread?.projectId;
    if (projectId === undefined) {
      return undefined;
    }
    const { settings } = yield* Effect.orDie(projects.equipped(projectId));
    return { settings, uses: thread?.model };
  });
  type Place = NonNullable<Effect.Success<ReturnType<typeof placeOf>>>;

  /** The model for a task there, or else for all small things, and how it works. */
  const smallIn = Effect.fnUntraced(function* ({ settings, uses }: Place, task: ModelTask) {
    const offered = yield* engines.allowed(settings);
    const said = (modelOption(settings, task.name) ?? settings.smallModel)?.value;
    const choice =
      said === undefined
        ? undefined
        : yield* profiles
            .choose(said, { settings, effort: null })
            .pipe(Effect.catchTag("NotFound", () => Effect.undefined));
    const chosen = offered.find(({ id, engine }) => id === choice?.model && engine === choice.engine);
    if (chosen !== undefined) {
      return {
        model: chosen,
        speed: speedFor(chosen, choice?.speed),
        effort: choice?.effort ?? null,
        options: choice?.setup?.options ?? {},
      };
    }
    const cheapest = cheapestOf(offered, uses);
    const engine = cheapest && (yield* engines.offering(settings, cheapest.id));
    const model = offered.find((one) => one.id === cheapest?.id && one.engine === engine);
    return model && { model, speed: speedFor(model), effort: null, options: {} };
  });

  /** One that is named, with what runs it there. */
  const namedIn = Effect.fnUntraced(function* ({ settings }: Place, id: ModelId) {
    const engine = yield* engines.offering(settings, id);
    const model = (yield* engines.models).find((one) => one.id === id && one.engine === engine);
    return model && { model, speed: speedFor(model), effort: null, options: {} };
  });

  /** One try. It fails where the model did not get to say anything: the engine has asked it again by then, if that helps. */
  const once = Effect.fn("SideModels.once")(function* (trying: Trying) {
    const { of, model: named, task, instructions, text, schema } = trying;
    let used: UsageByModel = {};
    // Also if nobody waits for the answer any more, as far as the engine has told of it by then.
    yield* Effect.addFinalizer(() => countFor(of, used));
    const place = yield* placeOf(of);
    const asks = place && (yield* named === undefined ? smallIn(place, task) : namedIn(place, named));
    const failed = (detail: string) =>
      new ModelFailed({ task: task.title, model: named ?? asks?.model.id ?? null, detail, used });
    const running = asks === undefined ? undefined : yield* engines.find(asks.model.engine);
    if (asks === undefined || running === undefined) {
      return yield* failed(
        named === undefined ? "there is none for small things there" : "nothing that may run it there offers it",
      );
    }
    const { engine, gone } = running;
    const { window, longestInput, longestAnswer } = asks.model.facts;
    const price = priceAt(asks.model.facts, asks.speed);
    const how = {
      model: { id: asks.model.id, window, longestInput, longestAnswer, price },
      effort: asks.effort,
      ...(asks.speed === "normal" ? {} : { speed: asks.speed }),
      options: asks.options,
      instructions,
    };
    let answer: string | undefined;
    let problem: string | undefined;
    const atOnce = engine.ask;
    if (atOnce !== undefined) {
      const told = yield* atOnce({ ...how, text, ...(schema === undefined ? {} : { schema }) }).pipe(
        Effect.raceFirst(Effect.andThen(gone, () => Effect.fail(failed("what ran it was turned off")))),
        Effect.catchTag("EngineFailed", ({ cause }) =>
          Effect.fail(failed(cause instanceof Error ? cause.message : "it broke")),
        ),
      );
      used = told.used;
      if (told.problem !== undefined) {
        return yield* failed(told.problem);
      }
      return { said: told.text, used, model: asks.model.id };
    }
    const hear = (told: ReadonlyArray<EngineEvent>) =>
      Effect.sync(() => {
        for (const event of told) {
          if ("used" in event) {
            used = addUsed(used, event.used.models);
          }
          if (event._tag === "Item" && event.content._tag === "Assistant") {
            answer = event.content.text;
            problem = event.content.error ?? undefined;
          }
          if (event._tag === "Ended" && event.state !== "done") {
            problem ??= event.reason ?? "it stopped";
          }
        }
      });
    /** Of no thread: what is left of it when the server stops is forgotten as that of a thread that is gone. */
    const id = yield* Effect.acquireRelease(orDieAway(asked(sessions.addAside(engine.id))), (added) =>
      Effect.gen(function* () {
        const kept = yield* asked(sessions.get(added));
        if (kept !== undefined && kept.native !== null) {
          yield* engine.forget(kept.native);
        }
        yield* asked(sessions.remove(added));
      }).pipe(Effect.ignore({ log: "Warn", message: "An engine did not forget a session" })),
    );
    const record = (told: ReadonlyArray<EngineEvent>) =>
      Effect.andThen(
        Effect.forEach(
          told,
          (event) => (event._tag === "Opened" ? orDieAway(asked(sessions.setNative(id, event.native))) : Effect.void),
          { discard: true },
        ),
        hear(told),
      );
    // In a scope of its own, so that it is closed before it is forgotten.
    yield* Effect.scoped(
      Effect.gen(function* () {
        const session = yield* engine.open({
          id,
          from: { _tag: "New", seed: undefined },
          unsure: { messages: [], items: [] },
          tools: [],
          toolsets: [],
          sink: {
            record,
            inTransaction: { guard: Effect.void, record },
            live: () => Effect.void,
            measured: () => Effect.void,
          },
        });
        yield* session.configure({ ...how, compactAt: null, maxSteps: null });
        yield* session.submit({ id, text, images: [] });
        yield* session.settled;
      }),
    ).pipe(
      Effect.raceFirst(Effect.andThen(gone, () => Effect.fail(failed("what ran it was turned off")))),
      Effect.catchTags({
        EngineFailed: ({ cause }) => Effect.fail(failed(cause instanceof Error ? cause.message : "it broke")),
        SessionLost: () => Effect.fail(failed("it broke")),
        LeaseLost: () => Effect.fail(failed("it broke")),
      }),
    );
    if (problem !== undefined) {
      return yield* failed(problem);
    }
    return { said: answer ?? "", used, model: asks.model.id };
  }, Effect.scoped);

  /** Asks until `read` can use what the model said, each time with what was wrong with the last answer. */
  const until = Effect.fnUntraced(function* <A>(
    trying: Trying,
    read: (said: string) => Effect.Effect<Result.Result<A, string>>,
  ): Effect.fn.Return<Answer<A>, ModelFailed> {
    const { task } = trying;
    let used: UsageByModel = {};
    let model: ModelId | null = null;
    let { instructions } = trying;
    for (let tries = 0; tries < MOST_TRIES; tries += 1) {
      const told: Effect.Success<ReturnType<typeof once>> = yield* once({ ...trying, instructions }).pipe(
        Effect.catchTag(
          "ModelFailed",
          (error) =>
            new ModelFailed({
              task: task.title,
              model: error.model,
              detail: error.detail,
              used: addUsed(used, error.used),
            }),
        ),
      );
      used = addUsed(used, told.used);
      ({ model } = told);
      const found = yield* read(withoutThought(told.said));
      if (Result.isSuccess(found)) {
        return { answer: found.success, used };
      }
      const wrong = Excerpt.start(Excerpt.line(found.failure), LONGEST_PROBLEM);
      instructions = `${trying.instructions}\n\nYou have answered this before, and that could not be used: ${wrong}`;
    }
    // Without its words, which are of the conversation.
    yield* Effect.logWarning("A model gave no answer that can be used", { task: task.name, model });
    return yield* new ModelFailed({ task: task.title, model, detail: "it gave no usable answer", used });
  });

  const ask = Effect.fn("SideModels.ask")(({ check, ...question }: TextQuestion) =>
    until(question, (said) => {
      const text = plainText(said);
      const wrong = text === "" ? "It was empty." : check?.(text);
      return Effect.succeed(wrong === undefined ? Result.succeed(text) : Result.fail(wrong));
    }),
  );

  const askingFor = <A>(schema: Schema.ConstraintCodec<A, unknown>) => {
    const decode = Schema.decodeEffect(Schema.fromJsonString(schema));
    const { schema: wanted } = Schema.toJsonSchemaDocument(schema);
    const told = encodeJson(wanted);
    /** The last object that fits: what a model thinks of before it answers may have some too. */
    const read = Effect.fnUntraced(function* (said: string): Effect.fn.Return<Result.Result<A, string>> {
      let problem = "There is no JSON object in it.";
      for (const one of objectsIn(said).toReversed()) {
        const found = yield* Effect.result(decode(one));
        if (Result.isSuccess(found)) {
          return Result.succeed(found.success);
        }
        problem = found.failure.message;
      }
      return Result.fail(problem);
    });
    return Effect.fn("SideModels.askFor")((question: Question) =>
      until(
        {
          ...question,
          schema: wanted,
          instructions: `${question.instructions}\n\nAnswer with JSON alone, which fits this JSON Schema:\n${told}`,
        },
        read,
      ),
    );
  };

  const askFor: SideModels["Service"]["askFor"] = Effect.fnUntraced(function* (schema, question) {
    return yield* askingFor(schema)(question);
  });

  const small: SideModels["Service"]["small"] = Effect.fn("SideModels.small")(function* (of, task) {
    const place = yield* placeOf(of);
    return place && (yield* smallIn(place, task))?.model;
  });

  const offered = Effect.fn("SideModels.offered")(function* (projectId: ProjectId) {
    const { settings } = yield* Effect.orDie(projects.equipped(projectId));
    return yield* engines.allowed(settings);
  });

  return SideModels.of({ ask, count: countFor, askFor, small, offered });
});

export const SideModelsLive = Layer.effect(SideModels, makeSideModels()).pipe(
  Layer.provide(Layer.merge(ThreadStoreLive, SessionStoreLive)),
);
