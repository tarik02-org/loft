import type { Sign } from "@loft/domain/Mention";
import type { PluginId } from "@loft/domain/Plugin";
import type { SuggestProps, Suggested, SuggestedGroup } from "@loft/plugin/web/Suggested";
import { Suggestions } from "@loft/plugin/web/Suggestions";
import type { SuggestionsFor } from "@loft/plugin/web/Suggestions";
import type { ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

interface OfferedByPlugin extends Suggested {
  readonly plugin: PluginId;
}
export interface OfferedGroup extends Omit<SuggestedGroup, "rows"> {
  readonly key: string;
  readonly rows: ReadonlyArray<OfferedByPlugin>;
}

interface AskedProps extends Omit<SuggestProps, "children"> {
  readonly children: (groups: ReadonlyArray<OfferedGroup>) => ReactNode;
}

interface PluginSuggestionsProps extends AskedProps {
  readonly sign: Sign;
}

interface NestedProps extends AskedProps {
  readonly all: ReadonlyArray<{
    readonly plugin: PluginId;
    readonly key: string;
    readonly thing: SuggestionsFor;
  }>;
}

/** Each asks by itself, and one that breaks offers nothing. */
function Nested({ all, children, ...asked }: NestedProps): ReactNode {
  const [first, ...rest] = all;
  if (first === undefined) {
    return children([]);
  }
  const {
    plugin,
    key,
    thing: { Suggest },
  } = first;
  const others = (before: ReadonlyArray<OfferedGroup>) => (
    <Nested all={rest} {...asked}>
      {(after) => children([...before, ...after])}
    </Nested>
  );
  return (
    <PluginBoundary key={key} plugin={plugin} instead={others([])}>
      <Suggest {...asked}>
        {(groups) =>
          others(
            groups.map((group, index) => ({
              ...group,
              key: `${key} ${index}`,
              rows: group.rows.map((row) => ({ ...row, plugin })),
            })),
          )
        }
      </Suggest>
    </PluginBoundary>
  );
}

/** What plugins offer for what is typed behind a sign. */
export function PluginSuggestions({ sign, ...asked }: PluginSuggestionsProps) {
  const { contributed } = usePlugins();
  const all = addedTo(contributed, Suggestions).filter(
    ({ thing }) => thing.sign === sign && (asked.before === undefined || thing.before?.test(asked.before) === true),
  );
  return <Nested all={all} {...asked} />;
}
