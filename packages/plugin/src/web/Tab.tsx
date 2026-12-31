import type { PluginTarget } from "@loft/domain/Mention";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import type { ComponentType, ReactNode } from "react";

import type { MenuEntry } from "@loft/ui/ContextMenu";

import { Opening } from "../Opening.ts";
import type { Command } from "../client/Command.ts";
import type { TabAddress, TabKind, TabOf } from "../client/Tab.ts";
import type { ChoicesProps } from "./Choice.ts";

export type Icon = ComponentType<{ readonly className?: string; readonly "aria-hidden"?: true }>;

/** What all tabs of a kind are called where a person says how they open. */
export interface TabKindLabel {
  readonly title: string;
  readonly icon: Icon;
}

export interface TabLabel {
  readonly title: string;
  readonly icon: ReactNode;
  /** What a phone has over it instead, for a tab that says its title itself. */
  readonly head?: { readonly title: string; readonly below: string } | undefined;
  /** The address of what it shows, outside of Loft: the menu of the tab copies it. */
  readonly link?: string | undefined;
  /** What can be done with it, at the top of its menu. */
  readonly entries?: () => ReadonlyArray<MenuEntry>;
}

export interface TabProps<Params> {
  readonly params: Params;
  readonly project: Project;
  /** Whether it is in sight. */
  readonly shown: boolean;
  /** Whether it is the one that the person is in: of several that are in sight, what they type goes there. */
  readonly active: boolean;
  /** Shows another tab in the place of this one, in front only if this one is. */
  readonly become: (address: TabAddress) => void;
}

/** A tab as a page of its own, in no project. */
export interface PageProps<Params> extends Pick<TabProps<Params>, "params" | "become"> {
  /** What stands at its top and moves with it, where it is opened from the bar of a phone; nothing elsewhere. */
  readonly title: ReactNode;
}

/** Draws `children` with how many things wait for the person there; nothing where that is not known for sure. */
export type WaitingCount = ComponentType<{ readonly children: (count: number | undefined) => ReactNode }>;

/**
 * A row of the sidebar, which is there while the plugin runs. It begins behind "Show more", and the person says where it
 * stands. On a phone the first of those that are always shown have a button in the bar, and the others are in the list
 * of the settings.
 */
interface InBar {
  readonly title: string;
  readonly icon: Icon;
  /** Asked for as long as the app is open, so it goes by what is known already. */
  readonly Count?: WaitingCount;
}

/** What a person can open from "+". */
interface Entry {
  readonly title: string;
  readonly icon: Icon;
  /** What there is of this kind, which is shown as a page of its own and found by the search. */
  readonly Choices?: ComponentType<ChoicesProps>;
  /** Whether it makes something, such as a page of a browser, and does not only show what there is. */
  readonly isNew?: boolean;
  /** What shows it and takes it away: its keys stand beside it. */
  readonly command?: Command;
  /** Has a button with this icon over a thread on a phone, which does what `command` does. */
  readonly overThread?: Icon;
}

/** What the app tells of something that is kept of tabs. */
export interface Keeping {
  /** Whether somebody looks at one of them now. What nobody looks at neither asks nor tells the person anything. */
  readonly isLookedAt: boolean;
  /** Lets go of it, as there is nothing left to keep. */
  readonly onEnd: () => void;
}

/** What goes on of a tab while nobody looks at it, such as a connection, also in another project and on another page. */
interface Keeps<Params> {
  /** Tabs with the same are kept as one. Nothing for one of which there is nothing to keep. */
  readonly by: (params: Params) => string | undefined;
  /**
   * Is there from when such a tab is first looked at until the app lets go of it: when the last of them is closed, when
   * nobody has looked for a while, or when there are too many. What it draws is not seen.
   */
  readonly Kept: ComponentType<Keeping & { readonly params: Params }>;
}

/** A kind of tab as the app knows it. */
export interface Tab {
  readonly name: string;
  readonly render: (props: TabProps<Schema.Json>) => ReactNode;
  /** Without it there is none where there is no project. */
  readonly page: ((props: PageProps<Schema.Json>) => ReactNode) | undefined;
  readonly bar: (InBar & { readonly address: TabAddress }) | undefined;
  /** Draws `children` with what the tab is called now. */
  readonly Label: ComponentType<{
    readonly params: Schema.Json;
    /** The project whose tab it is; none for a page of its own. */
    readonly projectId: ProjectId | undefined;
    readonly children: (label: TabLabel) => ReactNode;
  }>;
  /** What a message speaks of when the tab is dragged into it; nothing if it cannot be. */
  readonly mention: (params: Schema.Json, projectId: ProjectId) => PluginTarget | undefined;
  readonly kind: TabKind;
  /** Without it the kind is not among those in the settings. */
  readonly kindLabel: TabKindLabel | undefined;
  /** Under "+", if a person can open one from there. */
  readonly entry: (Entry & { readonly address: TabAddress | undefined }) | undefined;
  /** What goes with the tab when a person closes it. */
  readonly onClose: (params: Schema.Json) => void;
  readonly closesForAll: (params: Schema.Json) => (() => void) | undefined;
  /** The one to show for a person who wants the closed one back; nothing if it cannot come back. */
  readonly comesBack: (params: Schema.Json, projectId: ProjectId) => Effect.Effect<TabAddress | undefined, Reason>;
  /** See `Keeps`. */
  readonly keptBy: (params: Schema.Json) => string | undefined;
  readonly keep: (params: Schema.Json, keeping: Keeping) => ReactNode;
}

/** How a kind of tab looks. */
export interface TabLook<Params> {
  readonly render: (props: TabProps<Params>) => ReactNode;
  /** Draws `children` with what the tab is called now. */
  readonly Label: ComponentType<{
    readonly params: Params;
    /** The project whose tab it is; none for a page of its own. */
    readonly projectId: ProjectId | undefined;
    readonly children: (label: TabLabel) => ReactNode;
  }>;
  /** The same where there is no project, for what is not of one: it is opened there by what else has a page. */
  readonly page?: (props: PageProps<Params>) => ReactNode;
  /** Has its page with `params` be a row of the sidebar, and on a phone a button of the bar if there is room. */
  readonly bar?: InBar & { readonly params: Params };
  /** Where it has an `entry` that says it, this is not needed. */
  readonly kindLabel?: TabKindLabel;
  /**
   * Without `Choices`, or while there are none, it opens the tab with `params`. Without `params` it is there only while
   * there is something to choose.
   */
  readonly entry?: Entry &
    ({ readonly params: Params } | { readonly params?: never; readonly Choices: ComponentType<ChoicesProps> });
  /** What goes with the tab when a person closes it, but not when the tab is only hidden, or closed by the plugin. */
  readonly onClose?: (params: Params) => void;
  /**
   * What closes it for all who are at it, while `onClose` leaves it to them. The menu of the tab has both then. Nothing
   * where there is no difference now.
   */
  readonly closesForAll?: (params: Params) => (() => void) | undefined;
  /**
   * The one to show for a person who wants a closed tab back, or nothing if it cannot come back. Without it, that is the
   * same one. For what may be gone by then, as with `onClose`.
   */
  readonly comesBack?: (params: Params, projectId: ProjectId) => Effect.Effect<TabAddress | undefined, Reason>;
  readonly keeps?: Keeps<Params>;
}

const notReadable = () => (
  <p className="p-8 text-center text-sm text-muted-foreground">
    This tab is from another version of the plugin and can no longer be shown.
  </p>
);

/** Makes a kind of tab as the app takes it, of what `tabOf` says of it and of its look. */
export const makeTab = <Params,>(
  { plugin, name, kind, at, read, mention }: TabOf<Params>,
  { render, page, bar, Label, kindLabel, entry, onClose, closesForAll, comesBack, keeps }: TabLook<Params>,
): Tab => {
  const called = kindLabel ?? (entry === undefined ? undefined : { title: entry.title, icon: entry.icon });
  return {
    name,
    kind,
    render: ({ params, ...props }) =>
      Option.match(read(params), {
        onNone: notReadable,
        onSome: (known) => render({ ...props, params: known }),
      }),
    page:
      page === undefined
        ? undefined
        : ({ params, ...props }) =>
            Option.match(read(params), {
              onNone: notReadable,
              onSome: (known) => page({ ...props, params: known }),
            }),
    bar: bar === undefined ? undefined : { ...bar, address: at(bar.params) },
    Label: ({ params, projectId, children }) =>
      Option.match(read(params), {
        onNone: () => children({ title: called?.title ?? name, icon: called === undefined ? null : <called.icon /> }),
        onSome: (known) => (
          <Label params={known} projectId={projectId}>
            {children}
          </Label>
        ),
      }),
    mention: (params, projectId) =>
      Option.getOrUndefined(Option.map(read(params), (known) => mention(known, projectId))),
    kindLabel: called,
    entry:
      entry === undefined
        ? undefined
        : { ...entry, address: entry.params === undefined ? undefined : at(entry.params) },
    onClose: (params) => {
      const known = read(params);
      if (Option.isSome(known)) {
        onClose?.(known.value);
      }
    },
    closesForAll: (params) =>
      Option.getOrUndefined(Option.flatMapNullishOr(read(params), (known) => closesForAll?.(known))),
    comesBack: (params, projectId) =>
      comesBack === undefined
        ? Effect.succeed({ plugin, tab: name, params })
        : Option.match(read(params), {
            onNone: () => Effect.undefined,
            onSome: (known) => comesBack(known, projectId),
          }),
    keptBy: (params) => Option.getOrUndefined(Option.flatMapNullishOr(read(params), (known) => keeps?.by(known))),
    keep: (params, keeping) => {
      const known = read(params);
      return keeps === undefined || Option.isNone(known) ? null : <keeps.Kept params={known.value} {...keeping} />;
    },
  };
};

/** Kinds of tabs. */
export class TabKinds extends Opening<TabKinds, Tab>()("@loft/plugin/web/TabKinds") {}
