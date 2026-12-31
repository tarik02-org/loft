import { describeMachine } from "@loft/client/equipment/machines";
import type { ManyTo } from "@loft/client/equipment/manySandboxes";
import { BY_PROJECT, inOrder, SANDBOX_GROUPS, SANDBOX_ORDERS, wordsOf } from "@loft/client/equipment/sandboxes";
import type { Sandbox } from "@loft/client/equipment/sandboxes";
import { useSeveral } from "@loft/client/finding/several";
import type { Several } from "@loft/client/finding/several";
import { useShownZone } from "@loft/client/finding/shownZone";
import { useEnvironmentProviders } from "@loft/client/queries/lists";
import { useCreateMachine, useSleepTimes } from "@loft/client/queries/machines";
import { ENV, refOf } from "@loft/domain/Equipment";
import { EnvironmentId } from "@loft/domain/Environment";
import { facetOf, fits, groupsOf, stillThere } from "@loft/plugin/client/facets";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { VitalsContext } from "@loft/plugin/kit/Vitals";
import { AddButton } from "@loft/ui/AddButton";
import { DialogPresence } from "@loft/ui/dialogs";
import { Empty } from "@loft/ui/notes";
import { Select, SelectSeveral } from "@loft/ui/select";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { ShownThing } from "@loft/ui/ShownThing";
import { STEPS } from "@loft/ui/stepAlong";
import { Things } from "@loft/ui/Things";
import { useNow } from "@loft/ui/useNow";
import * as SearchWords from "@loft/utils/SearchWords";
import { useNavigate } from "@tanstack/react-router";
import { ArrowDownUpIcon, BoxesIcon } from "lucide-react";
import { Fragment, useContext, useState } from "react";
import type { KeyboardEvent } from "react";

import { MadeDialog } from "#/components/environments/MadeDialog.tsx";
import { ManyBar } from "#/components/environments/ManyBar.tsx";
import { ManyDialog } from "#/components/environments/ManyDialog.tsx";
import { NOT_MADE, templateEntries, useOfferedTemplates } from "#/components/environments/newWays.ts";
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
  return templateEntries(offered, ({ id }) => {
    making.mutate({ templateId: id, projectId: null }, { failed: NOT_MADE });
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

const rowAt = (element: EventTarget | null) => {
  const id = element instanceof Element ? element.closest("[data-setting]")?.getAttribute("data-setting") : undefined;
  return id === null || id === undefined ? undefined : EnvironmentId.make(id);
};

/** `STEPS` of a list where several can be chosen: with Shift that chooses too. A row has Space itself. */
const stepsChoosing = (several: Several<EnvironmentId>) => ({
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
    const from = rowAt(event.target);
    if (from === undefined || event.nativeEvent.isComposing) {
      STEPS.onKeyDown(event);
      return;
    }
    const { key, shiftKey, ctrlKey, metaKey } = event;
    if (key === "a" && (ctrlKey || metaKey)) {
      event.preventDefault();
      several.all();
    } else if (key === "Escape" && several.ids.size > 0) {
      event.preventDefault();
      event.stopPropagation();
      several.none();
    } else {
      STEPS.onKeyDown(event);
      const to = rowAt(document.activeElement);
      if (shiftKey && key.startsWith("Arrow") && to !== undefined && to !== from) {
        several.add(from);
        several.reachTo(to);
      }
    }
  },
});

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
  const several = useSeveral(found.map(({ environment }) => environment.id));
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
        <div {...stepsChoosing(several)} className="text-sm">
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
          {found.map((one, index) => {
            const { environment, group } = one;
            const isFirst = found[index - 1]?.group !== group;
            return (
              <Fragment key={environment.id}>
                {isFirst && <GroupHead group={group} sandboxes={found.filter((other) => other.group === group)} />}
                <SandboxRow
                  sandbox={one}
                  choice={{
                    isChosen: several.ids.has(environment.id),
                    isChoosing: several.ids.size > 0,
                    onTurn: () => {
                      several.turn(environment.id);
                    },
                    onReach: () => {
                      several.reachTo(environment.id);
                    },
                    onHold: () => {
                      several.add(environment.id);
                    },
                  }}
                  namesServer={namesServer}
                  onOpen={() => {
                    setOpenId(environment.id);
                  }}
                  onMenu={() => {
                    stay(environment.id);
                  }}
                />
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

interface GroupHeadProps {
  readonly group: Sandbox["group"];
  readonly sandboxes: ReadonlyArray<Sandbox>;
}

const GroupHead = ({ group, sandboxes }: GroupHeadProps) => (
  <>
    <h2 className="flex gap-1.5 px-2 pt-3.5 pb-1 text-sm font-medium text-faint-foreground">
      {SANDBOX_GROUPS.find(({ id }) => id === group)?.name}
      <span className="font-normal tabular-nums">{sandboxes.length}</span>
    </h2>
    {group === "away" && <WhyAway sandboxes={sandboxes} />}
  </>
);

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
