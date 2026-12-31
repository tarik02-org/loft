import { FolderChanges } from "@loft/plugin/web/FolderChanges";
import type { ChangesInProps } from "@loft/plugin/web/FolderChanges";

import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

const NOTHING: Parameters<ChangesInProps["children"]>[0] = [];

/** Draws with what has changed in folders, as far as a plugin that runs knows it. */
export function ChangesIn(props: ChangesInProps) {
  const [knows] = addedTo(usePlugins().contributed, FolderChanges);
  return knows === undefined ? props.children(NOTHING) : <knows.thing.In {...props} />;
}
