import { toggleNews } from "@loft/client/timeline/openNames";
import type { RowOf } from "@loft/client/timeline/row";
import * as Arr from "effect/Array";
import { useContext } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";
import { MoreButton } from "#/components/timeline/MoreButton.tsx";
import { PluginRow } from "#/components/timeline/PluginRow.tsx";
import { Report } from "#/components/timeline/SubagentRows.tsx";
import { WokenRow } from "#/components/timeline/WokenRow.tsx";
import { RowTimestamp } from "@loft/ui/parts";

/** What woke the agent, which had nothing to tell of it. Its arrow opens what the agent did then, too. */
export function NewsRow({ row: { all, expanded } }: { readonly row: RowOf<"news"> }) {
  const { open } = useContext(TimelineContext);
  const [first] = all;
  const ofPlugin = all.filter((one) => one.kind === "plugin");
  if (Arr.isReadonlyArrayNonEmpty(ofPlugin)) {
    return <PluginRow all={ofPlugin} isOpen={expanded} isNews />;
  }
  switch (first.kind) {
    case "woken":
      return (
        <div data-anchor={first.id}>
          <WokenRow row={first} />
        </div>
      );
    case "report":
      return (
        <div data-anchor={first.id}>
          <Report
            row={first}
            more={
              <MoreButton
                isOpen={expanded}
                onPress={() => {
                  toggleNews(open, all);
                }}
              />
            }
          />
        </div>
      );
    case "plugin":
      return null;
  }
}

/** Over what the agent did, within what woke it. */
export const Took = ({ row: { label, at } }: { readonly row: RowOf<"took"> }) => (
  <p className="flex min-h-6 items-center gap-2 px-1 pt-1 text-sm text-muted-foreground tabular-nums">
    {label}
    <RowTimestamp at={at} className="ms-auto" />
  </p>
);
