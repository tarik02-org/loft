import { Looks } from "@loft/plugin/web/Looks";
import type { Icon } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";

/** The drawing is of Lobe Icons: `THIRD_PARTY_NOTICES.json`. */
const Mark: Icon = ({ className }) => (
  <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M16 6H8v12h8V6zm4 16H4V2h16v20z" />
  </svg>
);

/** Says how the engine looks beside its models. */
export const openCodeWebPlugin = WebPlugin.make({
  id: "opencode",
  name: "OpenCode",
  description: "How it looks.",
  layer: Looks.add({ of: "engine", icon: Mark }),
});

export default openCodeWebPlugin;
