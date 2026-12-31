import { UsageByModel } from "@loft/domain/Engine";
import { ModelId, partsOf } from "@loft/domain/Model";
import type { Model, ModelFacts } from "@loft/domain/Model";
import type { ModelTask } from "@loft/domain/ModelTask";
import type { ProjectId } from "@loft/domain/Project";
import type { Protocol } from "@loft/domain/Provider";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import { Opening } from "../Opening.ts";
import type { ModelCatalog } from "./ModelCatalog.ts";

/** A model that a provider offers, with what Loft knows of it: from a catalog, or from a person. */
export interface ProvidedModel extends ModelFacts {
  /** The provider's name for it, which requests have. Loft's is `<provider>/<id>`. */
  readonly id: string;
  /** For people. */
  readonly name: string;
  /** Whose it is and what they call it, where that is certain: other providers may have the same one. */
  readonly made?: string;
  /** When it came out, where that is known: `2026-12-08`. */
  readonly released?: string;
  readonly protocol: Protocol;
  /**
   * Where the provider speaks that protocol, as the vendor's own library takes it: what comes before `/v1/messages` of
   * Anthropic, `/responses` and `/chat/completions` of OpenAI, and `/models` of Google.
   */
  readonly baseUrl: string;
}

/** A service that answers for models: a vendor, or a gateway in front of several. */
export interface ModelProvider {
  /** What the IDs of its models begin with. */
  readonly name: string;
  /** Without one it asks for none, as a server on one's own machine. */
  readonly key: Redacted.Redacted | null;
  /** Sent with each request beside the key. */
  readonly headers: Readonly<Record<string, Redacted.Redacted>>;
  /** Only those that people may choose. Take the ones whose protocol the engine speaks. */
  readonly models: ReadonlyArray<ProvidedModel>;
}

/** Finds a model, with who offers it; nothing once nobody does. */
export const findModel = (
  providers: ReadonlyArray<ModelProvider>,
  chosen: ModelId,
): { readonly provider: ModelProvider; readonly model: ProvidedModel } | undefined => {
  const parts = partsOf(chosen);
  const provider = providers.find(({ name }) => name === parts.provider);
  const model = provider?.models.find(({ id }) => id === parts.name);
  return provider === undefined || model === undefined ? undefined : { provider, model };
};

/** For programs and libraries that do not begin without a key: a provider that asks for none gets a word. */
export const openedKey = ({ key }: Pick<ModelProvider, "key">): string => (key === null ? "none" : Redacted.value(key));
export const openedHeaders = ({ headers }: Pick<ModelProvider, "headers">): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, Redacted.value(value)]));

/** A service that a person has set up, by its address, and the names it has for its models. */
export interface ServiceInUse {
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
}

/** A model gave no answer that is of use. What it took until then was paid for all the same, and is counted. */
export class ModelFailed extends Schema.TaggedError<ModelFailed>()("ModelFailed", {
  /** The title of the task that it was asked for, if it was one. */
  task: Schema.optionalKey(Schema.String),
  /** None where nobody can say which: only the way that asked knows it. */
  model: Schema.NullOr(ModelId),
  detail: Schema.String,
  used: UsageByModel,
}) {
  override get message(): string {
    return `${this.task === undefined ? "" : `${this.task}: `}${this.model ?? "the model"} didn't respond: ${this.detail}`;
  }
}

/** Whose question it is: what it takes counts there, and the settings of that place hold. `null` is Loft itself. */
export type Asker = { readonly threadId: ThreadId } | { readonly projectId: ProjectId } | null;

export interface Question {
  readonly of: Asker;
  /** What it is for. It is one of `ModelTasks`, where people say which model does it: see `small`. */
  readonly task: ModelTask;
  /** Asked instead of that, as somebody has said it for this one question. */
  readonly model?: ModelId;
  readonly instructions: string;
  readonly text: string;
}

export interface TextQuestion extends Question {
  /** What is wrong with an answer, for the model, which then tries again; nothing if it can be used. */
  readonly check?: (answer: string) => string | undefined;
}

export interface Answer<A = string> {
  readonly answer: A;
  /** To say what it took. It is counted already. */
  readonly used: UsageByModel;
}

/**
 * Models: who offers them, a question to one beside a conversation, which does not hear of it, and catalogs, which know
 * windows, prices and what else is the same for all who offer them.
 */
export class Models extends Opening<
  Models,
  ModelCatalog,
  {
    /** Where engines get models from. Ask each time: a person may have changed them. */
    readonly providers: Effect.Effect<ReadonlyArray<ModelProvider>>;
    /** At first, and whenever `providers` may be something else. */
    readonly changes: Stream.Stream<void>;
    /** Which services there are, without their keys. */
    readonly services: Effect.Effect<ReadonlyArray<ServiceInUse>>;
    /** Those that threads of a project may use, with what is known of them. */
    readonly offered: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<Model>>;
    /**
     * The model for a task of a thread, a project or Loft itself: what settings say for the task, or else for all small
     * things, or the cheapest that is offered there and whose price is known, for a thread only of the provider that it
     * uses. Nothing if there is none.
     */
    readonly small: (of: Asker, task: ModelTask) => Effect.Effect<Model | undefined>;
    /**
     * One question, with any engine that offers the model, and its answer as plain text. If that is empty or `check` has
     * something against it, the model tries again with what was wrong, three times in all. Whoever stops waiting stops it.
     */
    readonly ask: (question: TextQuestion) => Effect.Effect<Answer, ModelFailed>;
    /** The same with an answer by a schema of an object, which the provider holds the model to where it can. */
    readonly askFor: <A>(
      schema: Schema.ConstraintCodec<A, unknown>,
      question: Question,
    ) => Effect.Effect<Answer<A>, ModelFailed>;
  }
>()("@loft/plugin/server/Models") {}
