import { Button } from "@loft/ui/button";
import { useClosedByBack } from "@loft/ui/closing";
import { Sheet, SHEET_ROW } from "@loft/ui/Sheet";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import type { DockviewGroupPanel, IDockviewPanel } from "dockview-react";
import { ChevronLeftIcon, ChevronRightIcon, LayersIcon, SearchIcon, XIcon } from "lucide-react";
import { Fragment, useState } from "react";

import { Kinds } from "#/components/addTab/Asked.tsx";
import { hasPage, rowsOf } from "#/components/addTab/choices.ts";
import type { Row } from "#/components/addTab/choices.ts";
import { TERMINAL } from "#/components/addTab/kinds.ts";
import { useRunning } from "#/components/addTab/useRunning.ts";
import { useSources } from "#/components/addTab/useSources.tsx";
import type { Opening } from "#/components/addTab/useSources.tsx";
import { useProject } from "#/components/dock/DockContext.tsx";
import type { OfDock } from "#/components/dock/DockContext.tsx";
import { InDock } from "#/components/dock/InDock.tsx";
import { TabLook } from "#/components/dock/TabFrame.tsx";
import type { TabFrameProps } from "#/components/dock/TabFrame.tsx";
import { tabNamed } from "#/components/dock/tabs.ts";
import { TrustOffer } from "#/components/environments/TrustOffer.tsx";
import { useDock } from "#/dock/useDock.ts";

function OpenRow({ api, title, icon, dot, onClose }: TabFrameProps) {
  return (
    <div className={cn("flex items-center rounded-(--control-radius)", api.isActive && "bg-chosen")}>
      <button
        type="button"
        aria-current={api.isActive ? "page" : undefined}
        className={cn(SHEET_ROW, "min-w-0 flex-1")}
        onClick={() => {
          api.setActive();
        }}
      >
        <span aria-hidden className="flex text-muted-foreground [&_img]:size-5 [&_svg]:size-5">
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {dot}
      </button>
      <Button
        size="icon"
        variant="ghost-muted"
        className="size-11"
        aria-label={`Close ${title}`}
        onClick={(event) => {
          // Several may be closed one after another.
          event.stopPropagation();
          onClose();
        }}
      >
        <XIcon className="size-4.5" />
      </Button>
    </div>
  );
}

const openRow = (tab: TabFrameProps) => <OpenRow {...tab} />;

const isBeside = ({ api: { component } }: IDockviewPanel) => component !== "thread" && component !== "draft";
const besideIn = ({ api }: OfDock["dock"]) => api.panels.filter(isBeside).map(({ id }) => id);

interface OpenSheetProps extends OfDock {
  /** Where what is opened comes. */
  readonly group: DockviewGroupPanel;
  /** That of the button. */
  readonly className: string;
}

/** All that is open beside the conversations of a project, and all that can be. */
export function OpenSheet({ dock, group, className }: OpenSheetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { length } = useDock(dock, besideIn);
  return (
    <>
      <button
        type="button"
        aria-label={length === 0 ? "What is open" : `What is open, ${length}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={cn(
          "flex cursor-pointer items-center justify-center gap-1 px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent [&_svg]:size-5",
          className,
        )}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        <LayersIcon aria-hidden />
        {length > 0 && <span className="text-sm font-medium tabular-nums">{length}</span>}
      </button>
      <Sheet isWhole open={isOpen} label="Open" onOpenChange={setIsOpen}>
        <Opened
          dock={dock}
          group={group}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      </Sheet>
    </>
  );
}

function Opened({ dock, group, onClose }: Omit<OpenSheetProps, "className"> & { readonly onClose: () => void }) {
  const project = useProject();
  return (
    <InDock dock={dock} from={group.id}>
      <All dock={dock} group={group} project={project} onClose={onClose} />
    </InDock>
  );
}

const HEADING = "px-3 pt-3 pb-1 text-sm font-medium text-muted-foreground";

function All({ onClose, ...opening }: Opening & { readonly onClose: () => void }) {
  const { dock, project } = opening;
  const { sources, isStarting, hasEnvironments } = useSources(opening);
  /** The kind whose choices take the place of all others. */
  const [page, setPage] = useState<string>();
  const [query, setQuery] = useState("");
  const { problem, run } = useRunning({ isStarting, onDone: onClose });
  const beside = useDock(dock, besideIn);
  const openPage = (id: string | undefined) => {
    setPage(id);
    setQuery("");
  };
  useClosedByBack(page !== undefined, () => {
    openPage(undefined);
  });
  const press = ({ kind, choice }: Row) => {
    if (choice === undefined && hasPage(kind)) {
      openPage(kind.id);
    } else {
      run((choice ?? kind).run);
    }
  };
  const isFirst = page === undefined && query.trim() === "";
  // What most people want of it on a phone, which has no button for it over a thread.
  const ordered = sources.toSorted((one, other) => Number(other.id === TERMINAL) - Number(one.id === TERMINAL));
  return (
    <Kinds sources={ordered} asked={{ project, query, page }}>
      {(kinds) => {
        const opened = kinds.find(({ id }) => id === page);
        const rows = rowsOf(kinds, page, query);
        return (
          <>
            {opened !== undefined && (
              <div className="px-2">
                <button
                  type="button"
                  aria-label={`Back from ${opened.title}`}
                  className={cn(SHEET_ROW, "font-semibold")}
                  onClick={() => {
                    openPage(undefined);
                  }}
                >
                  <ChevronLeftIcon aria-hidden />
                  {opened.title}
                </button>
              </div>
            )}
            <label className="mx-3 mb-1 flex h-12 shrink-0 cursor-text items-center gap-2.5 rounded-(--control-radius) bg-secondary px-3 has-focus-visible:ring-2 has-focus-visible:ring-ring">
              {isStarting ? (
                <Spinner tone="muted" />
              ) : (
                <SearchIcon aria-hidden className="size-4.5 text-muted-foreground" />
              )}
              <input
                type="text"
                enterKeyHint="go"
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                aria-label={opened === undefined ? "Search what to open" : `Search: ${opened.title}`}
                placeholder={opened === undefined ? "Open…" : "Search"}
                value={query}
                className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-placeholder"
                onChange={({ currentTarget }) => {
                  setQuery(currentTarget.value);
                }}
                onKeyDown={({ key, nativeEvent }) => {
                  const [best] = rows;
                  if (key === "Enter" && !nativeEvent.isComposing && query.trim() !== "" && best !== undefined) {
                    press(best);
                  }
                }}
              />
            </label>
            {problem !== undefined && (
              <div role="alert" className="flex flex-wrap items-center gap-2 px-5 py-1.5 text-sm text-error-foreground">
                <span className="wrap-anywhere">{problem.message}</span>
                <TrustOffer error={problem} />
              </div>
            )}
            <div key={page} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-2 pb-2">
              {isFirst && beside.length > 0 && (
                <section aria-label="Open">
                  <h2 className={HEADING}>Open</h2>
                  <TabLook value={openRow}>
                    {/* Whichever is chosen comes in the place of this one. */}
                    <div role="presentation" onClick={onClose}>
                      {beside.map((id) => {
                        const panel = dock.api.getPanel(id);
                        const Tab = panel === undefined ? undefined : tabNamed(panel.api.component)?.Tab;
                        return panel === undefined || Tab === undefined ? null : (
                          <Tab
                            key={id}
                            api={panel.api}
                            containerApi={dock.api}
                            params={panel.params ?? {}}
                            tabLocation="header"
                            dock={dock}
                          />
                        );
                      })}
                    </div>
                  </TabLook>
                </section>
              )}
              {rows.map((row, index) => {
                const { key, heading, kind, choice } = row;
                const { title, detail } = choice ?? kind;
                const leadsOn = choice === undefined && hasPage(kind);
                return (
                  <Fragment key={key}>
                    {heading !== undefined && <h2 className={HEADING}>{heading}</h2>}
                    <button
                      type="button"
                      disabled={isStarting}
                      // The one that the keyboard's own button opens.
                      className={cn(SHEET_ROW, index === 0 && query.trim() !== "" && "bg-accent")}
                      onClick={() => {
                        press(row);
                      }}
                    >
                      <span
                        aria-hidden
                        className="flex size-5 items-center justify-center [&_img]:size-5 [&_svg]:size-5"
                      >
                        {choice?.icon ?? kind.icon}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{title}</span>
                      {detail !== undefined && (
                        <span className="max-w-2/5 truncate text-sm text-muted-foreground">{detail}</span>
                      )}
                      {leadsOn && <ChevronRightIcon aria-hidden />}
                    </button>
                  </Fragment>
                );
              })}
              {opened?.isComing === true ? (
                <div role="status" aria-label="Loading more" className="flex h-12 items-center px-3">
                  <Spinner tone="muted" />
                </div>
              ) : (
                rows.length === 0 && <p className="py-6 text-center text-muted-foreground">No results</p>
              )}
              {!hasEnvironments && isFirst && (
                <p className="px-3 pt-2 text-sm text-muted-foreground">Add an environment to open a terminal in it.</p>
              )}
            </div>
          </>
        );
      }}
    </Kinds>
  );
}
