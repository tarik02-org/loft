import * as Schema from "effect/Schema";

/** Where in the workspace a kind of tab opens: `docs/internals/interface.md`. */
export const PanelArea = Schema.Literals(["main", "side", "bottom"]);
export type PanelArea = typeof PanelArea.Type;

/**
 * What becomes of a tab that nobody has pressed, as when an agent uses a browser. `front` is before the others beside it,
 * but never before what the person is in.
 */
export const ComesUp = Schema.Literals(["off", "behind", "front"]);
export type ComesUp = typeof ComesUp.Type;

/** What a person wants otherwise than usual for one kind of tab. */
export const Panel = Schema.Struct({
  area: Schema.optionalKey(PanelArea),
  /** Whether it comes up over all others. */
  isMaximized: Schema.optionalKey(Schema.Boolean),
  comesUp: Schema.optionalKey(ComesUp),
});
export type Panel = typeof Panel.Type;

/** It is only about looks, and agents are not told. */
export const Panels = Schema.Struct({
  /** Whether nothing opens that nobody has pressed, whatever is said of its kind. */
  isQuiet: Schema.optionalKey(Schema.Boolean),
  /** By the names of kinds. Those whose plugin is off stay in it. */
  kinds: Schema.optionalKey(Schema.Record(Schema.String, Panel)),
});
export type Panels = typeof Panels.Type;
