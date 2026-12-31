import type { Project } from "@loft/domain/Project";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { carrying } from "@loft/plugin/kit/carried";
import { GlanceRow, GlanceRows } from "@loft/ui/glance";
import * as Plural from "@loft/utils/Plural";
import { GlobeIcon } from "lucide-react";

import { isBlank } from "../Browser.ts";
import { browserAt } from "../client/addresses.ts";
import { titleOf } from "../client/pages.ts";
import { mentionOf, PLUGIN } from "../mention.ts";
import { useBrowsers, usePages } from "./aperture.ts";

/** Beside a thread, at a glance: the browsers of its project, by what they show. */
export function BrowsersBlock({ project }: { readonly project: Project }) {
  const { browsers } = useBrowsers();
  const tabs = usePages([project.id]) ?? [];
  const { open } = useTabs();
  const start = useStart();
  const rows = browsers
    .filter(({ projectId }) => projectId === project.id)
    .map(({ id, label }) => {
      const pages = tabs.filter((tab) => tab.id === id && tab.isOpen && !isBlank(tab));
      return (
        <GlanceRow
          key={id}
          icon={<GlobeIcon aria-hidden />}
          tip={pages.length === 0 ? undefined : pages.map(titleOf).join("\n")}
          detail={pages.length === 0 ? undefined : Plural.count(pages.length, "tab")}
          onCarry={carrying({ plugin: PLUGIN, ...mentionOf(id), label })}
          onClick={() => {
            start(open(browserAt({ id })));
          }}
        >
          {label}
        </GlanceRow>
      );
    });
  return <GlanceRows rows={rows} of="browsers" />;
}
