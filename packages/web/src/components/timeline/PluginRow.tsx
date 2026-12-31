import { showHidden } from "@loft/domain/hiddenText";
import type { PluginItem } from "@loft/domain/Thread";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import type { ItemLook } from "@loft/plugin/web/Item";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { copyText, textFrom } from "@loft/ui/copying";
import { RowTimestamp } from "@loft/ui/parts";
import { OPENS } from "@loft/ui/opens";
import * as Arr from "effect/Array";
import { CopyIcon, PanelRightOpenIcon, PuzzleIcon, QuoteIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { MoreButton } from "#/components/timeline/MoreButton.tsx";
import { toggleNews } from "@loft/client/timeline/openNames";
import { textOf, useThreadId, useWholeItem, wholeText } from "@loft/client/thread/longParts";
import { itemRowOf, usePlugins } from "#/plugins/plugins.ts";
import type { RowOf } from "@loft/client/timeline/row";
import { LogRow, RowChevron, RowDetails } from "@loft/ui/LogRow";

/** Something that a plugin put there, all that it says, and how the plugin draws it. */
interface Drawn {
  readonly row: RowOf<"plugin">;
  readonly item: PluginItem;
  /** Whether some of it is on its way. */
  readonly isPartial: boolean;
}

interface PluginRowProps {
  /** One, or several of one thing, the oldest first. */
  readonly all: Arr.NonEmptyReadonlyArray<RowOf<"plugin">>;
  readonly isOpen: boolean;
  /** Whether all that they say, and what the agent did then, is in rows below. */
  readonly isNews?: boolean;
}

/** What a plugin put into the thread, as the plugin draws it, or in its plain words where that cannot. */
export const PluginRow = ({ all, ...props }: PluginRowProps) => (
  <WithWhole rows={all}>
    {(drawn) => (Arr.isReadonlyArrayNonEmpty(drawn) ? <OfOne all={drawn} {...props} /> : null)}
  </WithWhole>
);

const NONE: ReadonlyArray<Drawn> = [];
/** Each is read by itself. */
function WithWhole({
  rows: [row, ...others],
  before = NONE,
  children,
}: {
  readonly rows: ReadonlyArray<RowOf<"plugin">>;
  readonly before?: ReadonlyArray<Drawn>;
  readonly children: (all: ReadonlyArray<Drawn>) => ReactNode;
}): ReactNode {
  const whole = useWholeItem(useThreadId(), row?.item);
  if (row === undefined) {
    return children(before);
  }
  const drawn = { row, item: whole?._tag === "Plugin" ? whole : row.content, isPartial: whole === undefined };
  return (
    <WithWhole key={row.id} rows={others} before={[...before, drawn]}>
      {children}
    </WithWhole>
  );
}

function OfOne({
  all,
  isOpen,
  isNews = false,
}: Omit<PluginRowProps, "all"> & { readonly all: Arr.NonEmptyReadonlyArray<Drawn> }) {
  const items = Arr.map(all, ({ item }) => item);
  const last = Arr.lastNonEmpty(items);
  const known = itemRowOf(usePlugins().contributed, last.kind);
  const item = items.length === 1 ? last : (known?.news?.together(items) ?? last);
  return <Look item={item}>{(look) => <DrawnRow all={all} look={look} isOpen={isOpen} isNews={isNews} />}</Look>;
}

/** How the plugin draws an item, or its plain words. */
function Look({
  item,
  children,
}: {
  readonly item: PluginItem;
  readonly children: (look: ItemLook) => ReactNode;
}): ReactNode {
  const { contributed } = usePlugins();
  const known = itemRowOf(contributed, item.kind);
  const plain = children(plainLook(item.text));
  const [plugin] = item.kind.split("/");
  const name = contributed.find((one) => one.plugin === plugin)?.plugin;
  return known === undefined || name === undefined ? (
    plain
  ) : (
    <PluginBoundary plugin={name} instead={plain}>
      <known.Look item={item}>{(look) => (look === undefined ? plain : children(look))}</known.Look>
    </PluginBoundary>
  );
}

/** One of those that the row above is for. */
export function Told({ row: { of, before, isAlone } }: { readonly row: RowOf<"told"> }) {
  const whole = useWholeItem(useThreadId(), of.item);
  const item = whole?._tag === "Plugin" ? whole : of.content;
  const known = itemRowOf(usePlugins().contributed, item.kind);
  return (
    <Look item={before === undefined ? item : (known?.news?.since(before.content, item) ?? item)}>
      {({ summary, details }) => (
        <div data-partial={whole === undefined ? "" : undefined} className="grid gap-1.5 px-1 pt-2.5">
          {!isAlone && (
            <p className="flex items-baseline gap-2 text-xs text-muted-foreground">
              <span data-find="" className="min-w-0 truncate">
                {showHidden(summary)}
              </span>
              <RowTimestamp at={of.at} />
            </p>
          )}
          {details}
        </div>
      )}
    </Look>
  );
}

const plainLook = (text: string): ItemLook => {
  const [title = "", ...rest] = showHidden(text).split("\n");
  return {
    icon: <PuzzleIcon aria-hidden className="size-4 text-icon-muted" />,
    title,
    summary: "",
    ...(rest.length === 0
      ? {}
      : {
          details: (
            <p data-find="" className="text-xs wrap-anywhere whitespace-pre-wrap select-text">
              {rest.join("\n")}
            </p>
          ),
        }),
  };
};

function DrawnRow({
  all,
  look: { icon, title, summary, details, tab, isCard = false },
  isOpen,
  isNews,
}: Omit<PluginRowProps, "all"> & {
  readonly all: Arr.NonEmptyReadonlyArray<Drawn>;
  readonly look: ItemLook;
}) {
  const { open, cite } = useContext(TimelineContext);
  const threadId = useThreadId();
  const { row: last } = Arr.lastNonEmpty(all);
  /** All that one of them says in plain words. */
  const plainOf = ({ row: { item, content } }: Drawn) => {
    const whole = wholeText(threadId, textOf(item, content.text));
    return typeof whole === "string" ? showHidden(whole) : whole.then(showHidden);
  };
  const allPlain = () => {
    const texts = all.map(plainOf);
    return texts.every((text) => typeof text === "string")
      ? texts.join("\n\n")
      : Promise.all(texts.map((text) => Promise.resolve(text))).then((whole) => whole.join("\n\n"));
  };
  const tabs = useTabs();
  const start = useStart();
  const hasDetails = details !== undefined || isNews === true;
  const isExpanded = hasDetails && isOpen;
  const unfold = () => {
    toggleNews(
      open,
      Arr.map(all, ({ row }) => row),
    );
  };
  // Where there is a tab, the row leads to it, and only the arrow opens what is below.
  const act =
    tab !== undefined
      ? () => {
          start(tabs.open(tab));
        }
      : hasDetails
        ? unfold
        : undefined;
  const label = showHidden(title);
  return (
    <ContextMenu
      render={<div data-partial={all.some(({ isPartial }) => isPartial) ? "" : undefined} />}
      entries={() => [
        tab !== undefined && {
          label: "Open",
          icon: PanelRightOpenIcon,
          onSelect: () => {
            start(tabs.open(tab));
          },
        },
        {
          label: "Copy as text",
          icon: CopyIcon,
          onSelect: () => {
            copyText(allPlain());
          },
        },
        {
          label: "Cite",
          icon: QuoteIcon,
          onSelect: () => {
            cite(
              all.map((one) => ({
                source: { place: { _tag: "Text", position: one.row.item.position }, path: "/text" },
                text: textFrom(() => plainOf(one)),
              })),
            );
          },
        },
      ]}
    >
      {isCard ? (
        <button
          type="button"
          {...OPENS}
          aria-label={tab === undefined ? label : `Open ${label}`}
          className="my-1 flex h-12 max-w-full min-w-48 cursor-pointer items-center gap-2.5 rounded-xl border bg-card px-3 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:max-w-96"
          onClick={act}
        >
          {icon}
          <span className="min-w-0 flex-1">
            <span data-find="" className="block truncate">
              {label}
            </span>
            <span data-find="" className="block truncate text-xs text-muted-foreground">
              {showHidden(summary)}
            </span>
          </span>
        </button>
      ) : (
        <LogRow
          name={tab === undefined ? label : `Open ${label}`}
          expanded={tab === undefined ? isExpanded : undefined}
          onPress={act}
          {...(tab === undefined ? {} : { button: { ...OPENS, "aria-controls": undefined } })}
          icon={icon}
          label={
            <span className="flex min-w-0 items-baseline gap-2">
              <span data-find="" className="min-w-0 truncate font-medium text-foreground">
                {label}
              </span>
              {summary !== "" && (
                <span data-find="" className="max-w-3/4 shrink-0 truncate">
                  {showHidden(summary)}
                </span>
              )}
            </span>
          }
          // With something there, what is behind it is outside of the button that the row is.
          beside={tab !== undefined && hasDetails && <span />}
          trailing={
            <>
              <RowTimestamp at={last.at} className="leading-6" />
              {hasDetails &&
                (tab === undefined ? (
                  <RowChevron isOpen={isExpanded} />
                ) : (
                  <MoreButton isOpen={isExpanded} onPress={unfold} />
                ))}
            </>
          }
        >
          <RowDetails isOpen={isExpanded && isNews !== true}>
            <div className="pt-1 ps-6">{details}</div>
          </RowDetails>
        </LogRow>
      )}
    </ContextMenu>
  );
}
