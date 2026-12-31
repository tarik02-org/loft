import { PanelArea } from "@loft/domain/Panels";
import { FileAddress } from "@loft/domain/FilePlace";
import { TabAddress } from "@loft/plugin/client/Tab";
import type { ViewStore } from "@loft/plugin/client/view";
import { coderOf, decodeView } from "@loft/plugin/host/viewValues";
import { ContextTab, DraftTab, TerminalTab, ThreadTab } from "@loft/client/tabs/tabParams";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const WHERE = {
  id: Schema.String,
  group: Schema.String,
  index: Schema.Int,
  /** What the group was for. After a reload another one may have its ID. */
  area: PanelArea,
};
/** What a tab was, and its place. */
export const ClosedTab = Schema.Union([
  Schema.Struct({ ...WHERE, component: Schema.Literal("thread"), params: ThreadTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("draft"), params: DraftTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("terminal"), params: TerminalTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("file"), params: FileAddress }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("files"), params: Schema.Struct({}) }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("context"), params: ContextTab }),
  Schema.Struct({ ...WHERE, component: Schema.Literal("plugin"), params: TabAddress }),
]);
export type ClosedTab = typeof ClosedTab.Type;
const ClosedTabs = Schema.Array(ClosedTab);
const read = Schema.decodeUnknownOption(ClosedTab);

const AT = { tab: "", key: "closedTabs" };
/** As many as browsers have. */
const MOST = 25;
const NONE: ReadonlyArray<ClosedTab> = [];

/** The tabs that a person has closed in a project, the last one at the end. */
export const closedTabsIn = (store: ViewStore): ReadonlyArray<ClosedTab> =>
  decodeView(ClosedTabs, store.latest(AT), NONE);

export function keepClosedTabs(store: ViewStore, tabs: ReadonlyArray<ClosedTab>): void {
  store.set(AT, tabs.length === 0 ? undefined : coderOf(ClosedTabs).encode(tabs.slice(-MOST)));
}

interface Noted extends Pick<ClosedTab, "id" | "group" | "index" | "area"> {
  readonly component: string;
  readonly params: unknown;
}
export function noteClosedTab(store: ViewStore, tab: Noted): void {
  keepClosedTabs(store, [...closedTabsIn(store), ...Option.toArray(read(tab))]);
}
