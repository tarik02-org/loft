import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";

/** How a thread works for which nobody has chosen anything. */
export const PLAIN = {
  model: ModelId.make("demo/echo"),
  engine: EngineId.make("pi"),
  effort: null,
  context: null,
  cache: null,
  profileId: null,
  setup: null,
};
