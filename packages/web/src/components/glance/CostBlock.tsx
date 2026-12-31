import { PluginId } from "@loft/domain/Plugin";
import { addSpent, tokensOf } from "@loft/domain/Usage";
import type { Spent } from "@loft/domain/Usage";
import { Pages } from "@loft/plugin/web/Pages";
import { GlancePart, GlanceRow } from "@loft/ui/glance";
import { CoinsIcon } from "lucide-react";

import { useThreadGlance } from "#/components/glance/GlanceContext.ts";
import { addedAt } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { costOf, shortSpent, spentParts } from "@loft/domain/usageWords";

const USAGE = PluginId.make("usage");

/** The tokens only where nobody knows the price. */
const onlyCost = (spent: Spent) => (spent.cost === null ? shortSpent(spent) : costOf(spent));

/** What the thread has cost with its subagents. */
export function CostBlock() {
  const { usage, isUsageComing } = useThreadGlance();
  const openSettings = useOpenSettings();
  // What all has cost together is the page of a plugin, which may be off.
  const isThere = addedAt(usePlugins().contributed, Pages, "settings").some(({ plugin }) => plugin === USAGE);
  if (usage === undefined) {
    return isUsageComing ? <GlanceRow icon={<CoinsIcon aria-hidden />}>Cost</GlanceRow> : null;
  }
  const { total, subagents } = usage;
  const together = addSpent(total, subagents);
  if (tokensOf(together) === 0) {
    return null;
  }
  return (
    <GlanceRow
      icon={<CoinsIcon aria-hidden />}
      detail={shortSpent(together)}
      parts={{
        name: "cost",
        label: "Cost details",
        body: (
          <>
            {tokensOf(subagents) > 0 && (
              <>
                <GlancePart label="This thread">{onlyCost(total)}</GlancePart>
                <GlancePart label="Its subagents">{onlyCost(subagents)}</GlancePart>
              </>
            )}
            {spentParts(together).map(([label, count]) => (
              <GlancePart key={label} label={label}>
                {count}
              </GlancePart>
            ))}
          </>
        ),
      }}
      {...(isThere && {
        onClick: () => {
          openSettings(USAGE);
        },
      })}
    >
      Cost
    </GlanceRow>
  );
}
