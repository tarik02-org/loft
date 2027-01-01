import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { Tip } from "@loft/ui/Tip";
import { useNow } from "@loft/ui/useNow";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ChartColumnIcon } from "lucide-react";

import { Client, within } from "../client/days.ts";
import { useLimits, useShownLimits } from "../client/limits.tsx";
import { quotaRing } from "../client/limitWords.ts";
import { usageClient } from "../client/plugin.ts";

const Usage = later(() => import("./Usage.tsx").then((file) => file.Usage));

function QuotaRing() {
  const ring = quotaRing(useShownLimits(useLimits().data), useNow());

  if (ring === undefined) {
    return null;
  }

  const { label, tone, used } = ring;
  return (
    <Tip says={label}>
      <span role="img" aria-label={label} className="flex shrink-0">
        <svg
          viewBox="0 0 16 16"
          className="size-4 -rotate-90"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          aria-hidden
        >
          <circle cx="8" cy="8" r="6" opacity="0.2" />
          <circle
            cx="8"
            cy="8"
            r="6"
            pathLength="1"
            strokeDasharray={`${used} 1`}
            className={tone === "error" ? "text-destructive" : tone === "warning" ? "text-warning" : "text-primary"}
          />
        </svg>
      </span>
    </Tip>
  );
}

/** The page of what agents used, and of what is left. */
export const usageWebPlugin = WebPlugin.drawn(usageClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) =>
      Pages.add({
        at: "app",
        title: "Usage",
        icon: ChartColumnIcon,
        words: "cost price money tokens spent spending limits quota left remaining plan statistics project model",
        Mark: () => within(client)(<QuotaRing />),
        body: () => within(client)(<Usage />),
      }),
    ),
  ),
});

export default usageWebPlugin;
