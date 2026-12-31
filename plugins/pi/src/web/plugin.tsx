import { Looks } from "@loft/plugin/web/Looks";
import type { Icon } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Layer from "effect/Layer";

/** The drawing is of Lobe Icons: `THIRD_PARTY_NOTICES.json`. */
const Mark: Icon = ({ className }) => (
  <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" className={className}>
    <path d="M1 1h16.5v11H12v5.5H6.5V23H1V1zm5.5 5.5V12H12V6.5H6.5z M17.5 12H23v11h-5.5V12z" />
  </svg>
);

/** Says how the engine looks beside its models. */
export const piWebPlugin = WebPlugin.make({
  id: "pi",
  name: "Pi",
  description: "How it looks.",
  layer: Layer.mergeAll(Looks.add({ of: "engine", icon: Mark })),
});

export default piWebPlugin;
