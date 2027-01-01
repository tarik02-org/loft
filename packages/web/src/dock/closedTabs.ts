import { PanelArea } from "@loft/domain/Panels";
import { FileAddress } from "@loft/domain/FilePlace";
import { TabAddress } from "@loft/plugin/client/Tab";
import type { ViewStore } from "@loft/plugin/client/view";
import { coderOf, decodeView } from "@loft/plugin/host/viewValues";
import { ContextTab, DraftTab, TerminalTab, ThreadTab, TurnDiffTab } from "@loft/client/tabs/tabParams";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const WHERE = {
  id: Schema.String,
  group: Schema.String,
  index: Schema.Int,
  /** What the group was for. After a reload another one may have its ID. */
  area: PanelArea,
  /** A tab that stayed there, by which it is found also once it is for something else without those that went. */
  beside: Schema.optionalKey(Schema.String),
};
/** What a tab was, and its place. */
export const ClosedTab = Schema.Union([
  Schema.Struct({ ...WHERE, component: Schema.Literal("thread"), params: ThreadTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("draft"), params: DraftTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("terminal"), params: TerminalTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("file"), params: FileAddress }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("files"), params: Schema.Struct({}) }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("turnDiff"), params: TurnDiffTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("context"), params: ContextTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("plugin"), params: TabAddress }),
]);
export type ClosedTab = typeof ClosedTab.Type;
/** Those that went with one press come back with one. */
const ClosedTabs = Schema.Array(Schema.Array(ClosedTab));
const read = Schema.decodeUnknownOption(ClosedTab);

const AT = { tab: "", key: "closedTabs" };
/** As many presses as browsers have tabs. */
const MOST = 25;
const NONE: typeof ClosedTabs.Type = [];

/** The tabs that a person has closed in a project, the last ones at the end. */
export const closedTabsIn = (store: ViewStore): typeof ClosedTabs.Type =>
  decodeView(ClosedTabs, store.latest(AT), NONE);

export function keepClosedTabs(store: ViewStore, all: typeof ClosedTabs.Type): void {
  store.set(AT, all.length === 0 ? undefined : coderOf(ClosedTabs).encode(all.slice(-MOST)));
}

interface Noted extends Pick<ClosedTab, "id" | "group" | "index" | "area" | "beside"> {
  readonly component: string;
  readonly params: unknown;
}
/** In the order they were in. */
export function noteClosedTabs(store: ViewStore, tabs: ReadonlyArray<Noted>): void {
  const known = tabs.flatMap((tab) => Option.toArray(read(tab)));
  if (known.length > 0) {
    keepClosedTabs(store, [...closedTabsIn(store), known]);
  }
}
