import type { Rejected } from "@loft/domain/error";
import type { NewTemplate, SaveTemplate, Template } from "@loft/domain/Template";
import type { KindOfThings } from "@loft/plugin/server/Updatables";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Templates that follow a tag. Each has one build of it, and newer ones are among all that is updated. */
export class TemplateImages extends Context.Service<
  TemplateImages,
  {
    /** What is to be kept of a template that a person saves: with the build that its tag stands for. */
    readonly pinned: (input: SaveTemplate, before?: Template) => Effect.Effect<NewTemplate, Rejected>;
    /** Those that follow a tag, for the list of all that is updated. */
    readonly updates: KindOfThings;
  }
>()("@loft/server/machines/TemplateImages") {}
