import { describeMachine } from "@loft/client/equipment/machines";
import type { ManyTo } from "@loft/client/equipment/manySandboxes";
import { BY_PROJECT, inOrder, SANDBOX_GROUPS, SANDBOX_ORDERS, wordsOf } from "@loft/client/equipment/sandboxes";
import type { Sandbox } from "@loft/client/equipment/sandboxes";
import { useSeveral } from "@loft/plugin/client/several";
import { useChoosing } from "@loft/plugin/kit/choosing";
import { choiceOf } from "@loft/plugin/kit/ListSelection";
import { useShownZone } from "@loft/client/finding/shownZone";
import { useEnvironmentProviders } from "@loft/client/queries/lists";
import { useCreateMachine, useSleepTimes } from "@loft/client/queries/machines";
import { ENV, refOf } from "@loft/domain/Equipment";
import { EnvironmentId } from "@loft/domain/Environment";
import { facetOf, fits, groupsOf, stillThere } from "@loft/plugin/client/facets";
import { useStart } from "@loft/plugin/client/start";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { VitalsContext } from "@loft/plugin/kit/Vitals";
import { AddButton } from "@loft/ui/AddButton";
import { DialogPresence } from "@loft/ui/dialogs";
import { GroupHead } from "@loft/ui/GroupHead";
import { LoadMore, useMostShown } from "@loft/ui/LoadMore";
import { Empty } from "@loft/ui/notes";
import { Select, SelectSeveral } from "@loft/ui/select";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import { useNow } from "@loft/ui/useNow";
import * as SearchWords from "@loft/utils/SearchWords";
import { useNavigate } from "@tanstack/react-router";
import { ArrowDownUpIcon, BoxesIcon } from "lucide-react";
import { Fragment, useContext, useState } from "react";

import { MadeDialog } from "#/components/environments/MadeDialog.tsx";
import { ManyBar } from "#/components/environments/ManyBar.tsx";
import { ManyDialog } from "#/components/environments/ManyDialog.tsx";
import { NOT_MADE, templateEntries, useOfferedTemplates } from "#/components/environments/newWays.ts";
import { CREATE, useAskSandbox } from "#/components/environments/pastLimit.ts";
import { useSandboxFilter } from "#/components/environments/sandboxFilter.ts";
import { SandboxRow } from "#/components/environments/SandboxRow.tsx";
import { useSandboxes, useSandboxFacets, useShownSandboxes } from "#/components/environments/useSandboxes.ts";
import { useVitals } from "#/components/environments/useVitals.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { toSettings } from "#/components/frame/SettingsLink.tsx";

/** What makes one of each template that is offered here. It belongs to no project then, and is kept. */
export function useNewSandboxes() {
  const offered = useOfferedTemplates(useShownZone()?.id);
  const making = useCreateMachine();
  const start = useStart();
  const askSandbox = useAskSandbox();
  return templateEntries(offered, ({ id }) => {
    start(askSandbox(making.run, { templateId: id, projectId: null }, { failed: NOT_MADE, again: CREATE }));
  });
}

/** Why those are away that are, each reason once. */
function WhyAway({ sandboxes }: { readonly sandboxes: ReadonlyArray<Sandbox> }) {
  const now = useNow();
  const reasons = new Set(sandboxes.flatMap(({ machine }) => (machine ? [describeMachine(machine, now)] : [])));
  return [...reasons].map((reason) => (
    <p key={reason} className="px-2 pb-1 text-sm text-pretty text-muted-foreground md:text-xs">
      {reason}
    </p>
  ));
}

/** Which stay in sight whatever is looked for, until somebody looks for something else. */
function useStaying() {
  const shown = useContext(ShownThing);
  const navigate = useNavigate();
  const [ids, setIds] = useState<ReadonlySet<EnvironmentId>>(new Set());
  return {
    stays: (id: EnvironmentId) => id === shown.id || ids.has(id),
    /** What is done to one may take it out of what is looked for, and its row has the dialog. */
    stay: (id: EnvironmentId) => {
      setIds(new Set([...ids, id]));
    },
    letGo: () => {
      setIds(new Set());
      if (shown.id !== undefined) {
        void navigate({ to: ".", search: (search) => ({ ...search, row: undefined }), replace: true });
      }
    },
  };
}

/** Most are asleep or archived, and would bury those that somebody works in. */
const FEW = { first: 5, step: 20 };

/** What Loft made from templates, also what is kept: those first that work or need the person. */
function List() {
  const sandboxes = useShownSandboxes();
  const ways = useNewSandboxes();
  const facets = useSandboxFacets();
  const { stays, stay, letGo } = useStaying();
  const vitals = useVitals();
  const [filter, setFilter] = useSandboxFilter();
  const { words, order } = filter;
  const chosen = stillThere(facets, filter.chosen);
  const change = (next: Partial<typeof filter>) => {
    letGo();
    setFilter({ words, chosen, order, ...next });
  };
  const [openId, setOpenId] = useState<EnvironmentId>();
  const namesServer = useEnvironmentProviders().length > 1;
  useSleepTimes();
  const wanted = SearchWords.of(words);
  const found = inOrder(
    sandboxes.filter(
      (one) => stays(one.environment.id) || (SearchWords.areIn(wordsOf(one), wanted) && fits(facets, one, chosen)),
    ),
    order,
  );
  const { most, more } = useMostShown("sandboxes", { of: [words, ...chosen].join("\0"), ...FEW });
  const [isAllDrawn, setIsAllDrawn] = useState(false);
  const inGroups = SANDBOX_GROUPS.flatMap(({ id, name }) => {
    const those = found.filter(({ group }) => group === id);
    return those.length === 0 ? [] : [{ id, name, those }];
  });
  /** The first of each group, and all that somebody came for, has chosen or does something to. */
  const drawnWith = (picked: ReadonlySet<EnvironmentId>) =>
    inGroups.flatMap(({ id, those }) => {
      // A button in the place of the last one would save no room.
      const count = those.length === most(id) + 1 ? those.length : most(id);
      return those.filter(
        ({ environment }, index) =>
          isAllDrawn ||
          index < count ||
          stays(environment.id) ||
          picked.has(environment.id) ||
          environment.id === openId,
      );
    });
  const picking = useSeveral(
    found.map(({ environment }) => environment.id),
    (picked) => drawnWith(picked).map(({ environment }) => environment.id),
  );
  const several = {
    ...picking,
    // Nobody is to do something to what they have not seen.
    all: () => {
      setIsAllDrawn(true);
      picking.all();
    },
    none: () => {
      setIsAllDrawn(false);
      picking.none();
    },
  };
  const choosing = useChoosing(several, (raw) => EnvironmentId.make(raw));
  const drawn = drawnWith(several.ids);
  const [asked, setAsked] = useState<ManyTo>();
  if (asked !== undefined && several.ids.size === 0) {
    setAsked(undefined);
  }
  const orderName = SANDBOX_ORDERS.find(([id]) => id === order)?.[1];
  const [projects, ...groups] = groupsOf(facets, sandboxes, chosen);
  const [ofProjects = [], others = []] = [true, false].map((is) =>
    chosen.filter((one) => (facetOf(one) === BY_PROJECT) === is),
  );
  const open = sandboxes.find(({ environment }) => environment.id === openId);
  const add = ways.length > 0 && <AddButton to="Sandboxes" adds={ways} />;
  if (sandboxes.length === 0) {
    return (
      <section aria-label="Sandboxes" className="grid justify-items-center">
        <Empty>No sandboxes yet. Loft makes them from templates.</Empty>
        {add}
      </section>
    );
  }
  return (
    <VitalsContext value={vitals}>
      <section aria-label="Sandboxes" className="flex flex-1 flex-col">
        <div {...choosing} className="text-sm">
          <ListSearch
            what="sandboxes"
            words={words}
            onWords={(next) => {
              change({ words: next });
            }}
            groups={groups}
            chosen={others}
            onChoose={(next) => {
              change({ chosen: [...ofProjects, ...next] });
            }}
            end={
              <div className="ms-auto flex items-center gap-2 sm:h-7.5">
                {sandboxes.some(({ machine }) => machine?.takes !== undefined) && (
                  <Select
                    aria-label={`Order: ${orderName}`}
                    says={
                      <>
                        <ArrowDownUpIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
                        <span className="max-sm:hidden">{orderName}</span>
                      </>
                    }
                    options={SANDBOX_ORDERS}
                    value={order}
                    onChange={(next) => {
                      setFilter({ ...filter, order: next });
                    }}
                  />
                )}
                {add}
              </div>
            }
          >
            {projects !== undefined && projects.options.length > 1 && (
              <SelectSeveral
                aria-label={projects.heading}
                className="max-w-72 max-sm:flex-1"
                none="All projects"
                countOf={(count) => `${count} projects`}
                value={ofProjects}
                options={projects.options.toSorted(([, one], [, other]) => one.localeCompare(other))}
                onChange={(next) => {
                  change({ chosen: [...next, ...others] });
                }}
              />
            )}
          </ListSearch>
          {found.length === 0 && <p className="px-2 py-2 text-muted-foreground max-md:text-base">No results</p>}
          {/* In one list, so that a row that moves to another group keeps the dialog that was opened from it. */}
          {drawn.map((one, index) => {
            const { environment, group } = one;
            const here = inGroups.find(({ id }) => id === group);
            const count = here?.those.length ?? 0;
            return (
              <Fragment key={environment.id}>
                {drawn[index - 1]?.group !== group && (
                  <>
                    <GroupHead count={count}>{here?.name}</GroupHead>
                    {group === "away" && <WhyAway sandboxes={here?.those ?? []} />}
                  </>
                )}
                <SandboxRow
                  sandbox={one}
                  choice={choiceOf(several, environment.id)}
                  namesServer={namesServer}
                  onOpen={() => {
                    setOpenId(environment.id);
                  }}
                  onMenu={() => {
                    stay(environment.id);
                  }}
                />
                {drawn[index + 1]?.group !== group && (
                  <LoadMore
                    of={here?.name}
                    remaining={count - drawn.filter((other) => other.group === group).length}
                    onMore={() => {
                      more(group);
                    }}
                  />
                )}
              </Fragment>
            );
          })}
        </div>
        <ManyBar
          shown={found}
          chosen={found.filter(({ environment }) => several.ids.has(environment.id))}
          onAll={several.all}
          onNone={several.none}
          onDo={setAsked}
        />
      </section>
      <DialogPresence>
        {asked === undefined ? undefined : (
          <ManyDialog
            to={asked}
            ids={several.ids}
            onDone={several.none}
            onClose={() => {
              setAsked(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {open?.machine === undefined ? undefined : (
          <MadeDialog
            environment={open.environment}
            machine={open.machine}
            onClose={() => {
              setOpenId(undefined);
            }}
          />
        )}
      </DialogPresence>
    </VitalsContext>
  );
}

/** Among what a search of the settings has found: each leads to the page. */
function Found() {
  const navigate = useNavigate();
  return (
    <Things
      id={null}
      title="Sandboxes"
      empty="No sandboxes yet."
      things={useShownSandboxes()}
      keyOf={({ environment }) => environment.id}
      nameOf={({ environment }) => environment.name}
      detail={({ project }) => project?.name ?? ""}
      wordsOf={({ environment, template }) => `${refOf(ENV, environment.name)} ${template?.name ?? ""} sandbox`}
      iconOf={() => BoxesIcon}
      onOpen={({ environment }) => {
        void navigate({ to: "/sandboxes", search: { ...toSettings(undefined), row: environment.id } });
      }}
    />
  );
}

const Sandboxes = () => (useIsSearched() ? <Found /> : <List />);

export const sandboxesPage: OwnPage = {
  name: "sandboxes",
  title: "Sandboxes",
  icon: BoxesIcon,
  words: "environment virtual machine vm template awake asleep archived",
  Things: ({ children }) =>
    children(
      useSandboxes().map(({ environment: { id, name }, project, template }) => ({
        key: id,
        title: name,
        detail: project?.name,
        words: `${refOf(ENV, name)} ${template?.name ?? ""}`,
      })),
    ),
  body: Sandboxes,
};
