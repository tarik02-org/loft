import type { Api, Model } from "@earendil-works/pi-ai";
import type { Provider } from "@earendil-works/pi-ai/models";
import type { ChosenModel, EngineModel } from "@loft/engine/Engine";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { PiOptions } from "../options.ts";
import type { OnAnswered } from "./piProvider.ts";

/** What a session asks its model with. */
interface Asking {
  readonly chosen: ChosenModel;
  /** What Pi is to take for the model's window; zero if there is none to go by. */
  readonly window: number;
  readonly options: PiOptions;
  readonly onAnswered: OnAnswered;
}

/** What a service said in the headers of an answer. */
export interface AnswerHeaders {
  readonly provider: string;
  /** The name that the provider has for the model. */
  readonly model: string;
  readonly headers: Readonly<Record<string, string>>;
}
/** Hears of each answer to any session or question. Nobody does unless the plugin says so. */
export const OnHeaders = Context.Reference<(said: AnswerHeaders) => void>("@loft/plugin-pi/server/models/OnHeaders", {
  defaultValue: () => () => {},
});

/** Where sessions get their models from. Each has one of its own, as all that is said of how to ask is in it. */
export class Models extends Context.Service<
  Models,
  {
    /** Those that Loft does not have from a provider. */
    readonly own: ReadonlyArray<EngineModel>;
    /** As it is now: a person may have changed the provider since. Nothing if nobody offers the model any more. */
    readonly get: (
      asking: Asking,
    ) => Effect.Effect<{ readonly provider: Provider; readonly model: Model<Api> } | undefined>;
  }
>()("@loft/plugin-pi/server/models/Models") {}
