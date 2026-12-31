import { useZones } from "@loft/client/queries/lists";
import { WELL } from "@loft/domain/ConnectionStatus";
import { ZoneHereContext } from "@loft/plugin/host/zoneHere";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { OpenConnectionItemContext } from "@loft/plugin/web/Connections";
import type { Connected } from "@loft/plugin/web/Connections";
import type { Icon } from "@loft/plugin/web/Tab";
import { AppPage } from "@loft/ui/AppPage";
import { PartBoundary } from "@loft/ui/Boundary";
import { ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Empty } from "@loft/ui/notes";
import { ListFilter, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { ShownThing } from "@loft/ui/ShownThing";
import { besideButtons } from "@loft/ui/titleBar";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { CableIcon } from "lucide-react";
import { Suspense, useState } from "react";
import type { ReactNode } from "react";

import { waitingFor } from "#/components/connections/ConnectionsCount.tsx";
import { PageParts } from "#/components/frame/PageParts.tsx";
import { Adding, AddTo } from "#/components/settings/connections/AddTo.tsx";
import type { Chosen } from "#/components/settings/connections/AddTo.tsx";
import { Choices } from "#/components/settings/connections/KindPage.tsx";
import { KnownConnections } from "#/components/settings/connections/KnownConnections.tsx";
import type { KnownService } from "#/components/settings/connections/KnownConnections.tsx";
import { KINDS } from "#/components/settings/connections/kinds.ts";
import type { Service } from "#/components/settings/connections/service.ts";
import { allServices } from "#/components/settings/connections/services.ts";
import { connectionPages, hasPlaces } from "#/components/settings/pages.ts";
import { PlaceContext, useChosenPlace } from "#/components/settings/place.tsx";
import { PlacePicker } from "#/components/settings/PlacePicker.tsx";
import { useArePluginsHere, usePlugins } from "#/plugins/plugins.ts";

interface Destination {
  readonly section?: string | undefined;
  readonly bot?: string | undefined;
  readonly row?: string | undefined;
}

export function ConnectionsPage({ section, bot }: Destination) {
  const { row, place, settings } = useSearch({ from: "__root__" });
  const { contributed } = usePlugins();
  const zones = useZones();
  const isPhone = useIsPhone();
  const overview =
    section === "overview" || (!isPhone && section === undefined && bot === undefined && row === undefined);
  const chosen = useChosenPlace(place);
  const page = connectionPages(contributed).find((one) => one.name === section);
  const canChoose = page === undefined ? zones.length > 1 : hasPlaces(page, zones.length);
  const zone = canChoose ? chosen?.id : undefined;
  return (
    <PlaceContext value={zone}>
      <ZoneHereContext value={zone}>
        <KnownConnections services={allServices(contributed)} isLookedAt={overview}>
          {(known) => (
            <Workspace
              known={known}
              section={section}
              bot={bot}
              row={settings === undefined ? row : undefined}
              place={zone}
              canChoose={canChoose}
            />
          )}
        </KnownConnections>
      </ZoneHereContext>
    </PlaceContext>
  );
}

interface Item {
  readonly service: Service;
  readonly item: Connected;
}
const needs = ({ item }: Item) => waitingFor(item) > 0;

interface WorkspaceProps extends Destination {
  readonly known: ReadonlyArray<KnownService>;
  readonly place: string | undefined;
  readonly canChoose: boolean;
}

function Workspace({ known, section, bot, row, place, canChoose }: WorkspaceProps) {
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  const ready = useArePluginsHere();
  const pages = connectionPages(usePlugins().contributed);
  const usable = useIsUsableHere();
  const items = known.flatMap(({ service, connected }) =>
    connected.filter(({ inZones }) => usable(inZones)).map((item) => ({ service, item })),
  );
  const bots = items.filter(({ service }) => service.Item !== undefined);
  // Links made before each service had its own page name only a category and a row.
  const linked =
    row === undefined
      ? undefined
      : items.find(
          ({ service, item }) =>
            item.key === row && (section === undefined || service.name === section || service.for === section),
        );
  const current = bot === undefined ? linked : bots.find(({ item }) => item.key === bot);
  const selected = current?.service.Item === undefined ? undefined : current;
  const page =
    pages.find(({ name }) => name === linked?.service.name) ??
    pages.find(({ name }) => name === (section ?? linked?.service.for));
  const title =
    selected?.item.name ??
    page?.title ??
    (bot === undefined && (section === undefined || section === "overview") ? "Overview" : undefined);
  const atRoot = section === undefined && bot === undefined && row === undefined;
  const go = (next: Destination) => {
    void navigate({ to: "/connections", search: { place, ...next } });
  };
  const openBot = (key: string) => {
    go({ bot: key });
  };
  const services = known.map(({ service }) => service);
  return (
    <div className="flex min-w-0 flex-1">
      {(!isPhone || atRoot) && (
        <aside
          aria-label="Connections"
          className="flex w-52 shrink-0 flex-col border-e bg-sidebar/40 lg:w-60 max-md:w-full max-md:border-e-0"
        >
          <header
            ref={(element) => (element === null ? undefined : besideButtons(element))}
            className="flex min-h-12 items-center justify-between gap-2 border-b px-3 pt-(--room-above) ps-[max(--spacing(3),var(--room-start,0px)+--spacing(1))] max-md:min-h-(--strip-height)"
          >
            <h1 className="text-sm font-semibold max-md:text-base">Connections</h1>
            <AddTo services={services} label="Add" />
          </header>
          <nav
            aria-label="Connection categories"
            className="flex min-h-0 flex-col gap-4 overflow-y-auto p-2 pt-3 max-md:pb-32"
          >
            <RailRow
              icon={CableIcon}
              title="Overview"
              current={(!isPhone && atRoot) || section === "overview"}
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
                    current={selected === undefined && (page?.under?.name ?? page?.name) === kind.name}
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
      )}
      {(!isPhone || !atRoot) && (
        <div data-anchor="connections" className="flex min-w-0 flex-1">
          <AppPage
            key={selected?.item.key ?? page?.name ?? "overview"}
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
                  {page?.services !== undefined && (
                    <AddTo services={page.services} hasChoices={page.under === undefined} />
                  )}
                  {canChoose && <PlacePicker of={place} />}
                </>
              )
            }
          >
            <OpenConnectionItemContext value={openBot}>
              <ShownThing value={{ id: row, visit: 0 }}>
                {selected?.service.Item !== undefined ? (
                  <Suspense fallback={<SettingsOutline />}>
                    <PartBoundary
                      plugin={selected.service.plugin}
                      says={`Something went wrong in “${selected.service.title}”`}
                    >
                      <selected.service.Item itemKey={selected.item.key} />
                    </PartBoundary>
                  </Suspense>
                ) : page !== undefined ? (
                  <PageParts key={place} page={page} />
                ) : !ready || (!known.every((one) => one.isKnown) && bot !== undefined) ? (
                  <SettingsOutline />
                ) : bot !== undefined || (section !== undefined && section !== "overview") ? (
                  <Empty>This connection isn't available here.</Empty>
                ) : (
                  <Overview
                    items={items}
                    known={known}
                    onOpen={({ item, service }) => {
                      if (service.Item !== undefined) {
                        openBot(item.key);
                      } else {
                        go({ section: service.for, row: item.key });
                      }
                    }}
                  />
                )}
              </ShownThing>
            </OpenConnectionItemContext>
          </AppPage>
        </div>
      )}
    </div>
  );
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

interface OverviewProps {
  readonly items: ReadonlyArray<Item>;
  readonly known: ReadonlyArray<KnownService>;
  readonly onOpen: (one: Item) => void;
}
function Overview({ items, known, onOpen }: OverviewProps) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Chosen>();
  const words = SearchWords.of(query);
  const found =
    words.length === 0
      ? items
      : items.filter(({ service, item }) =>
          SearchWords.areIn(`${service.title} ${item.title} ${item.detail ?? ""} ${item.words ?? ""}`, words),
        );
  const group = (title: string, rows: ReadonlyArray<Item>) =>
    rows.length === 0 ? null : (
      <SettingsSection key={title} id={null} title={title}>
        {rows.map((one) => (
          <SettingsRow
            key={`${one.service.name}:${one.item.key}`}
            id={null}
            title={one.item.title}
            icon={one.item.icon ?? one.service.icon}
            description={one.item.detail}
            state={<ConnectionMark state={one.item.state ?? WELL} />}
            onOpen={() => {
              onOpen(one);
            }}
          />
        ))}
      </SettingsSection>
    );
  return (
    <>
      {items.length === 0 ? (
        <Choices title="Connect a service" known={known} onChoose={setChosen} />
      ) : (
        <>
          <ListFilter label="Filter connections" value={query} onChange={setQuery} />
          {found.length === 0 && <Empty>No connections match “{query}”.</Empty>}
          {group("Needs attention", found.filter(needs))}
          {KINDS.map((kind) =>
            group(
              kind.title,
              found.filter((one) => one.service.for === kind.for && !needs(one)),
            ),
          )}
        </>
      )}
      <Adding
        chosen={chosen}
        onClose={() => {
          setChosen(undefined);
        }}
      />
    </>
  );
}
