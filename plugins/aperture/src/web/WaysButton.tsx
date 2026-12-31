import type { ProjectId } from "@loft/domain/Project";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Note } from "@loft/ui/notes";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Sheet } from "@loft/ui/Sheet";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import { ApertureIcon, CheckIcon, RouteIcon, ServerIcon, SquareTerminalIcon, WaypointsIcon, XIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";

import type { BrowserId } from "../Browser.ts";
import { EVERYWHERE, OWN_KINDS, partsOfWay } from "../Way.ts";
import type { Way, WayId } from "../Way.ts";
import { useTab } from "./TabContext.ts";
import { isApertureOnPhone, useBrowsers, useGo, useWays, useWaysOf } from "./aperture.ts";

const ICONS: Readonly<Record<string, LucideIcon>> = { environment: ServerIcon, proxy: WaypointsIcon };
/** Those of other plugins stand between the two. */
const ORDER = [OWN_KINDS[0], undefined, OWN_KINDS[1]];
const placeOf = (kind: string) => ORDER.indexOf(OWN_KINDS.find((own) => own === kind));
const HEADING = "px-2 pt-2.5 pb-1 text-xs font-medium text-muted-foreground max-md:px-3";
const ROW =
  "flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-start text-sm outline-none enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-64 max-md:min-h-11 max-md:gap-3 max-md:rounded-lg max-md:px-3 max-md:text-base";

interface OfBrowser {
  readonly id: BrowserId;
  readonly projectId: ProjectId;
}

interface WayRowProps {
  readonly icon: LucideIcon;
  readonly name: string;
  readonly whyNot?: string | null;
  readonly isChosen: boolean;
  readonly isComing: boolean;
  readonly onChoose: () => void;
}

const WayRow = ({ icon: Icon, name, whyNot = null, isChosen, isComing, onChoose }: WayRowProps) => (
  <button
    type="button"
    aria-pressed={isChosen}
    disabled={whyNot !== null && !isChosen}
    className={cn(ROW, isChosen && "bg-foreground/[0.08]")}
    onClick={onChoose}
  >
    <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground opacity-80 max-md:size-5" />
    <span className="grid min-w-0 flex-1">
      <span className="truncate">{name}</span>
      {whyNot !== null && <span className="text-xs text-pretty text-muted-foreground">{whyNot}</span>}
    </span>
    {isComing ? <Spinner size="sm" /> : isChosen && <CheckIcon aria-hidden className="size-4 shrink-0" />}
  </button>
);

/** Through what the browser goes out, and what else there is. It holds for all of its tabs. */
function WayChoices({ id, projectId }: OfBrowser) {
  const offered = useWays(projectId);
  const said = useWaysOf(id);
  const go = useGo();
  const now = said.find(({ site }) => site === EVERYWHERE);
  const sites = said.filter(({ site }) => site !== EVERYWHERE);
  // One that is not offered any more is still what holds.
  const isKnown = now === undefined || offered === undefined || offered.some((way) => way.id === now.way);
  const all: ReadonlyArray<Way> = [
    ...(offered ?? []),
    ...(isKnown
      ? []
      : [{ id: now.way, kind: partsOfWay(now.way).kind, kindName: "", name: now.name, whyNot: "No longer available" }]),
  ];
  const kinds = [...Map.groupBy(all, ({ kind }) => kind)].toSorted(([one], [other]) => placeOf(one) - placeOf(other));
  const coming = go.isPending && go.variables.site === EVERYWHERE ? go.variables : undefined;
  const choose = (way: WayId | null) => {
    if (!go.isPending && way !== (now?.way ?? null)) {
      go.mutate({ browserId: id, site: EVERYWHERE, way }, { failed: SHOWN_HERE });
    }
  };
  return (
    <div className="max-h-[min(--spacing(112),var(--available-height,100%))] overflow-y-auto p-1 max-md:max-h-none max-md:px-2">
      <div role="group" aria-label="Connects through">
        <WayRow
          icon={ApertureIcon}
          name="Aperture directly"
          isChosen={now === undefined}
          isComing={coming?.way === null}
          onChoose={() => {
            choose(null);
          }}
        />
        {kinds.map(([kind, ways]) => {
          const title = ways.find(({ kindName }) => kindName !== "")?.kindName ?? "Others";
          return (
            <div key={kind} role="group" aria-label={title}>
              <p className={HEADING}>{title}</p>
              {ways.map((way) => (
                <WayRow
                  key={way.id}
                  icon={ICONS[kind] ?? SquareTerminalIcon}
                  name={way.name}
                  whyNot={way.whyNot}
                  isChosen={now?.way === way.id}
                  isComing={coming?.way === way.id}
                  onChoose={() => {
                    choose(way.id);
                  }}
                />
              ))}
            </div>
          );
        })}
      </div>
      {sites.length > 0 && (
        <div className="mt-1 border-t pt-1">
          <p className={HEADING}>Only for some sites</p>
          <ul>
            {sites.map(({ site, name }) => (
              <li key={site} className="flex min-h-7 items-center gap-2 ps-2 text-sm max-md:min-h-11 max-md:ps-3">
                <span className="min-w-0 flex-1 truncate">{site}</span>
                <span className="max-w-[40%] truncate text-xs text-muted-foreground">{name}</span>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`Remove ${site}`}
                  disabled={go.isPending}
                  onClick={() => {
                    go.mutate({ browserId: id, site, way: null }, { failed: SHOWN_HERE });
                  }}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {go.error !== null && (
        <div className="px-2 py-1.5">
          <Note tone="bad" role="alert">
            {go.error.message}
          </Note>
        </div>
      )}
    </div>
  );
}

/** The browser of the tab, once it is known, and the name of its way if that is another than the usual one. */
function useWayHere() {
  const { id } = useTab();
  const projectId = useBrowsers().browsers.find((one) => one.id === id)?.projectId;
  const name = useWaysOf(id).find(({ site }) => site === EVERYWHERE)?.name;
  return { of: projectId === undefined ? undefined : { id, projectId }, name };
}

interface Shown {
  readonly at: "address" | "sheet" | undefined;
  readonly show: (at: Shown["at"]) => void;
}
const ShownContext = createContext<Shown>({ at: undefined, show: () => {} });

/** Beside the address: through what the browser goes out. */
export function WaysButton() {
  const { of, name } = useWayHere();
  const { at, show } = useContext(ShownContext);
  return (
    of !== undefined && (
      <Popover
        open={at === "address"}
        onOpenChange={(isOpen) => {
          show(isOpen ? "address" : undefined);
        }}
      >
        <PopoverTrigger
          render={
            <Button
              size={name === undefined ? "icon-xs" : "xs"}
              variant="ghost-muted"
              className="shrink-0"
              aria-label={`Connects through ${name ?? "Aperture directly"}`}
            />
          }
        >
          <RouteIcon />
          {name !== undefined && <span className="max-w-32 truncate text-xs">{name}</span>}
        </PopoverTrigger>
        <PopoverPopup align="end" width="sm" padding="none">
          <WayChoices {...of} />
        </PopoverPopup>
      </Popover>
    )
  );
}

/** Has the list at hand for all that is in a workbench. A phone has it from below, as its bar has no room for the button. */
export function WithWays({ children }: { readonly children: ReactNode }) {
  const [at, show] = useState<Shown["at"]>();
  const { of } = useWayHere();
  return (
    <ShownContext value={{ at, show }}>
      {children}
      {of !== undefined && (
        <Sheet
          open={at === "sheet"}
          onOpenChange={(isOpen) => {
            show(isOpen ? "sheet" : undefined);
          }}
          label="Connects through"
        >
          <WayChoices {...of} />
        </Sheet>
      )}
    </ShownContext>
  );
}

/** The name of the way, if that is another than the usual one, and what shows the others. */
export function useWayOut() {
  const { show } = useContext(ShownContext);
  return {
    name: useWayHere().name,
    openWays: () => {
      show(isApertureOnPhone() ? "sheet" : "address");
    },
  };
}
