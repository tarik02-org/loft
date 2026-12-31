import { Addresses } from "@loft/plugin/client/Addresses";
import { Looks } from "@loft/plugin/web/Looks";
import type { Icon } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Layer from "effect/Layer";

import { REGISTRY, REGISTRY_OPTION } from "../registry.ts";

/** The drawing is of Lobe Icons: `THIRD_PARTY_NOTICES.json`. */
const Mark: Icon = ({ className }) => (
  <svg aria-hidden viewBox="0 0 24 24" fill="#d97757" fillRule="evenodd" className={className}>
    <path d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z" />
  </svg>
);

const claudeWebPlugin = WebPlugin.make({
  id: "claude",
  name: "Claude Agent",
  description: "How it looks.",
  layer: Layer.mergeAll(
    Looks.add({ of: "engine", icon: Mark }),
    Addresses.add({
      name: REGISTRY_OPTION,
      title: "Download from",
      hint: "An npm registry. Loft downloads the harness from there and checks it.",
      usual: REGISTRY,
    }),
  ),
});

export default claudeWebPlugin;
