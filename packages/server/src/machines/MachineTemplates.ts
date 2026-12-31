import type { NotFound, Rejected } from "@loft/domain/error";
import type { NewTemplate, Template, TemplateId } from "@loft/domain/Template";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What environments are made from. One that was made keeps what its template said then. */
export class MachineTemplates extends Context.Service<
  MachineTemplates,
  {
    readonly list: Effect.Effect<ReadonlyArray<Template>>;
    readonly get: (id: TemplateId) => Effect.Effect<Template, NotFound>;
    readonly create: (input: NewTemplate, newId?: string) => Effect.Effect<Template, NotFound | Rejected>;
    /** One that goes on to follow a tag keeps the image that it has by now, whatever is said here. */
    readonly update: (id: TemplateId, input: NewTemplate) => Effect.Effect<Template, NotFound | Rejected>;
    /** Gives it another image, if it still has this one and follows the same tag. Answers whether that was so. */
    readonly changeImage: (from: Pick<Template, "id" | "image" | "follows">, to: string) => Effect.Effect<boolean>;
    readonly remove: (id: TemplateId) => Effect.Effect<void>;
  }
>()("@loft/server/machines/MachineTemplates") {}
