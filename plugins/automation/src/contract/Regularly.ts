import * as Context from "effect/Context";
import type { ComponentType } from "react";

export interface BeginRegularlyProps {
  /** What it is called, until the person says something else. */
  readonly title: string;
  /** What the agent is asked. It may call a skill of the plugin. */
  readonly prompt: string;
  /** The `ModelTask` whose model it has, before that of all new threads. */
  readonly model?: string;
  readonly onClose: () => void;
}

/**
 * For other plugins: has something done by an agent again and again. The dialog asks when, and sets that up. To be shown
 * in a `DialogPresence`.
 */
export class Regularly extends Context.Service<Regularly, { readonly Dialog: ComponentType<BeginRegularlyProps> }>()(
  "automation/Regularly",
) {}
