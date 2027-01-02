import { useZones } from "@loft/client/queries/lists";
import { ZoneHereContext } from "@loft/plugin/host/zoneHere";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { useView } from "@loft/plugin/client/view";
import { OpenConnectionItemContext } from "@loft/plugin/web/Connections";
import type { Icon } from "@loft/plugin/web/Tab";
import { AppPage } from "@loft/ui/AppPage";
import { PartBoundary } from "@loft/ui/Boundary";
import { Empty } from "@loft/ui/notes";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { ShownThing } from "@loft/ui/ShownThing";
import { besideButtons } from "@loft/ui/titleBar";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { useNavigate, useSearch } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { CableIcon } from "lucide-react";
import { Suspense, useContext } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";

import { AddTo, Choices, Connecting, PageConnections } from "#/components/connections/AddTo.tsx";
import type { Selection } from "#/components/connections/AddTo.tsx";
import { Rows, useItemsHere } from "#/components/connections/KindPage.tsx";
import type { Item } from "#/components/connections/KindPage.tsx";
import { SectionSlot } from "#/components/sidebar/Section.tsx";
import { EditingPlace } from "#/components/settings/place.tsx";
import { waitingFor } from "#/components/connections/ConnectionsCount.tsx";
import { PageParts } from "#/components/frame/PageParts.tsx";
import { KINDS } from "#/components/connections/kinds.ts";
import { allServices } from "#/components/connections/services.ts";
import { connectionPages, hasPlaces } from "#/components/settings/pages.ts";
import { PlacePicker } from "#/components/settings/PlacePicker.tsx";
import { useArePluginsHere, usePlugins } from "#/plugins/plugins.ts";

interface Destination {
  readonly section?: string | undefined;
  readonly bot?: string | undefined;
  readonly row?: string | undefined;
}

function useDestination({ section: requested, bot }: Destination) {
  const search = useSearch({ from: "__root__" });
  const row = search.settings === undefined ? search.row : undefined;
  const isPhone = useIsPhone();
  const railOnly = isPhone && requested === undefined && bot === undefined && row === undefined;
  const section = requested ?? (railOnly || bot !== undefined ? undefined : "overview");
  const services = allServices(usePlugins().contributed);
  const page = connectionPages(services).find((one) => one.name === section);
  const zones = useZones();
  const canChoose = page === undefined ? zones.length > 1 : hasPlaces(page, zones.length);
  const place = canChoose ? zones.find((zone) => zone.id === search.place)?.id : undefined;
  return { section, bot, row, services, page, place, canChoose, railOnly, isPhone };
}

export function ConnectionsPage(destination: Destination) {
  const route = useDestination(destination);
  const { place, services, page, section } = route;
  const inspected = section === "overview" ? "all" : page?.under === undefined ? page?.services?.[0]?.for : undefined;
  return (
    <EditingPlace value={place}>
      <ZoneHereContext value={place}>
        <Connecting services={services} inspect={inspected}>
          {(selection) => <Workspace route={route} {...selection} />}
        </Connecting>
      </ZoneHereContext>
    </EditingPlace>
  );
}

const needs = ({ item }: Item) => waitingFor(item) > 0;

interface WorkspaceProps extends Selection {
  readonly route: ReturnType<typeof useDestination>;
}

function Workspace({ route, ...selection }: WorkspaceProps) {
  const { section, bot, row, page, place, canChoose, railOnly, isPhone } = route;
  const { known, onChoose } = selection;
  const navigate = useNavigate();
  const ready = useArePluginsHere();
  const items = useItemsHere(known);
  const bots = items.filter(({ service }) => service.Item !== undefined);
  const selected = bots.find(({ item }) => item.key === bot);
  const byName = new Map(known.map((one) => [one.service.name, one]));
  const shown = page?.services?.flatMap(({ name }) => byName.get(name) ?? []);
  const overview = section === "overview" && bot === undefined;
  const current = selected === undefined ? (page?.under?.name ?? page?.name) : undefined;
  const title = selected?.item.name ?? page?.title ?? (overview ? "Overview" : undefined);

  const go = (next: Destination) => {
    void navigate({ to: "/connections", search: { place, ...next } });
  };
  const openBot = (key: string) => {
    go({ bot: key });
  };

  const content = () => {
    if (selected?.service.Item !== undefined) {
      return (
        <Suspense fallback={<SettingsOutline />}>
          <PartBoundary plugin={selected.service.plugin} says={`Something went wrong in “${selected.service.title}”`}>
            <selected.service.Item itemKey={selected.item.key} />
          </PartBoundary>
        </Suspense>
      );
    }
    if (page !== undefined && shown !== undefined) {
      return (
        <PageConnections value={{ known: shown, onChoose }}>
          <PageParts key={place} page={page} />
        </PageConnections>
      );
    }
    if (!ready || (bot !== undefined && !known.every((one) => one.isKnown))) {
      return <SettingsOutline />;
    }
    return overview ? <Overview items={items} {...selection} /> : <Empty>This connection isn't available here.</Empty>;
  };

  return (
    <div className="flex min-w-0 flex-1">
      <Rail isPhone={isPhone} railOnly={railOnly}>
        <aside aria-label="Connections" className="flex min-h-0 w-full flex-1 flex-col max-md:bg-sidebar/40">
          <header
            ref={isPhone ? besideButtons : undefined}
            className="flex min-h-12 items-center justify-between gap-2 border-b pt-[calc(--spacing(1.5)+var(--room-above,0px))] pb-1.5 ps-[max(--spacing(3),var(--room-start,0px)+--spacing(1))] pe-[calc(--spacing(3)+var(--room-end,0px))] max-md:min-h-(--strip-height) max-md:py-0"
          >
            <h1 className="text-sm font-semibold max-md:text-base">Connections</h1>
            <AddTo {...selection} label="Add" />
          </header>
          <nav
            aria-label="Connection categories"
            className="flex min-h-0 flex-col gap-4 overflow-y-auto p-2 pt-3 max-md:pb-32"
          >
            <RailRow
              icon={CableIcon}
              title="Overview"
              current={overview}
              onOpen={() => {
                go({ section: "overview" });
              }}
            >
              {items.length}
            </RailRow>
            {bots.length > 0 && (
              <Group title="Chat bots">
                {bots.map(({ item, service }) => (
                  <RailRow
                    key={item.key}
                    icon={item.icon ?? service.icon}
                    title={item.name ?? item.title}
                    current={selected?.item.key === item.key}
                    onOpen={() => {
                      openBot(item.key);
                    }}
                  >
                    {waitingFor(item) > 0 && (
                      <span className="font-semibold text-warning-foreground">
                        {waitingFor(item)}
                        <span className="sr-only"> waiting for you</span>
                      </span>
                    )}
                  </RailRow>
                ))}
              </Group>
            )}
            <Group title="Services">
              {KINDS.map((kind) => {
                const group = known.filter(({ service }) => service.for === kind.for);
                const rows = items.filter(({ service }) => service.for === kind.for);
                if (
                  group.every((one) => one.isKnown && one.offered.length + one.connected.length === 0) &&
                  section !== kind.name
                ) {
                  return null;
                }
                return (
                  <RailRow
                    key={kind.name}
                    icon={kind.icon}
                    title={kind.title}
                    current={current === kind.name}
                    onOpen={() => {
                      go({ section: kind.name });
                    }}
                  >
                    {rows.some(needs) && (
                      <span role="img" aria-label="Needs you" className="size-2 rounded-full bg-warning" />
                    )}
                    {rows.length > 0 && rows.length}
                  </RailRow>
                );
              })}
            </Group>
          </nav>
        </aside>
      </Rail>
      {!railOnly && (
        <div data-anchor="connections" className="flex min-w-0 flex-1">
          <AppPage
            key={selected?.item.key ?? page?.name ?? "overview"}
            name={`connections ${selected?.item.key ?? page?.name ?? "overview"}`}
            title={
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  className="cursor-pointer text-muted-foreground hover:text-foreground max-md:hidden"
                  onClick={() => {
                    go({});
                  }}
                >
                  Connections
                </button>
                <span className="text-icon-muted max-md:hidden">/</span>
                <h2 className="truncate">{title}</h2>
              </div>
            }
            actions={
              selected === undefined && (
                <>
                  {shown !== undefined && (
                    <AddTo known={shown} onChoose={onChoose} hasChoices={page?.under === undefined} />
                  )}
                  {canChoose && <PlacePicker of={place} />}
                </>
              )
            }
          >
            <OpenConnectionItemContext value={openBot}>
              <ShownThing value={{ id: row, visit: 0 }}>{content()}</ShownThing>
            </OpenConnectionItemContext>
          </AppPage>
        </div>
      )}
    </div>
  );
}

function Rail({
  isPhone,
  railOnly,
  children,
}: {
  readonly isPhone: boolean;
  readonly railOnly: boolean;
  readonly children: ReactNode;
}) {
  const slot = useContext(SectionSlot);
  if (isPhone) {
    return railOnly ? children : null;
  }
  return slot === null ? null : createPortal(children, slot);
}

const Group = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <div role="group" aria-label={title} className="flex flex-col gap-0.5">
    <div className="px-2.5 pb-1 text-xs font-medium text-sidebar-muted-foreground">{title}</div>
    {children}
  </div>
);

interface RailRowProps {
  readonly icon: Icon;
  readonly title: string;
  readonly current: boolean;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}
const RailRow = ({ icon: Mark, title, current, onOpen, children }: RailRowProps) => (
  <button
    type="button"
    aria-label={title}
    aria-current={current ? "page" : undefined}
    className={cn(
      "flex min-h-8 cursor-pointer items-center gap-2 rounded-(--control-radius) px-2.5 text-sm font-medium outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 max-md:text-base",
      current
        ? "bg-sidebar-row-selected text-sidebar-foreground"
        : "text-faint-foreground max-md:text-sidebar-foreground",
    )}
    onClick={onOpen}
  >
    <Mark className="size-4 shrink-0" />
    <span className="min-w-0 flex-1 truncate text-start">{title}</span>
    <span className="flex items-center gap-2 text-xs font-normal text-sidebar-muted-foreground tabular-nums">
      {children}
    </span>
  </button>
);

const overviewGroup = (title: string, rows: ReadonlyArray<Item>) =>
  rows.length === 0 ? null : <Rows key={title} title={title} rows={rows} overview />;

interface OverviewProps extends Selection {
  readonly items: ReadonlyArray<Item>;
}

function Overview({ items, ...selection }: OverviewProps) {
  const [query, setQuery] = useView("connections/words", Schema.String, "");
  if (items.length === 0) {
    return <Choices title="Connect a service" {...selection} />;
  }
  const words = SearchWords.of(query);
  const found =
    words.length === 0
      ? items
      : items.filter(({ service, item }) =>
          SearchWords.areIn(`${service.title} ${item.title} ${item.detail ?? ""} ${item.words ?? ""}`, words),
        );

  return (
    <section aria-label="Connections">
      <ListSearch what="connections" words={query} onWords={setQuery} groups={[]} chosen={[]} onChoose={() => {}} />
      {found.length === 0 && <p className="px-2 py-2 text-muted-foreground max-md:text-base">No results</p>}
      {overviewGroup("Needs attention", found.filter(needs))}
      {KINDS.map((kind) =>
        overviewGroup(
          kind.title,
          found.filter((one) => one.service.for === kind.for && !needs(one)),
        ),
      )}
    </section>
  );
}
