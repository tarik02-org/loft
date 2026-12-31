import type { FactGroup } from "@loft/client/finding/threadCard";
import type { PluginId } from "@loft/domain/Plugin";
import { CardFacts } from "@loft/plugin/client/CardFacts";
import type { CardFact, CardFactsOf, FactSign, FactsAsked } from "@loft/plugin/client/CardFacts";
import { DiffStat } from "@loft/ui/DiffStat";
import { cn } from "@loft/ui/utils";
import {
  BotIcon,
  CircleDotIcon,
  FileDiffIcon,
  FolderGit2Icon,
  FolderKanbanIcon,
  GaugeIcon,
  GitBranchIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  LayersIcon,
  ServerIcon,
  UnplugIcon,
  WalletIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

const SIGNS: Readonly<Record<FactSign, LucideIcon>> = {
  branch: GitBranchIcon,
  changes: FileDiffIcon,
  context: GaugeIcon,
  cost: WalletIcon,
  environment: ServerIcon,
  issue: CircleDotIcon,
  project: FolderKanbanIcon,
  pull: GitPullRequestIcon,
  pullDraft: GitPullRequestDraftIcon,
  repository: FolderGit2Icon,
  subagents: BotIcon,
  unplugged: UnplugIcon,
  zone: LayersIcon,
};
const TONES: Readonly<Record<NonNullable<CardFact["tone"]>, string>> = {
  bad: "text-destructive-foreground",
  good: "text-success-foreground",
  warning: "text-warning-foreground",
};
const toneOf = ({ tone }: CardFact) => (tone === undefined ? undefined : TONES[tone]);

interface Added {
  readonly plugin: PluginId;
  readonly key: string;
  readonly thing: CardFactsOf;
}
type Draw = (groups: ReadonlyArray<FactGroup>) => ReactNode;

/** Asks one after the other. Each may use hooks, and so it has a component of its own around the next. */
function Asked({
  among: [first, ...others],
  known,
  asked,
  children,
}: {
  readonly among: ReadonlyArray<Added>;
  readonly known: ReadonlyArray<FactGroup>;
  readonly asked: FactsAsked;
  readonly children: Draw;
}): ReactNode {
  if (first === undefined) {
    return children(known.toSorted((one, other) => one.order - other.order));
  }
  const { plugin, key, thing } = first;
  const { ids, order, Facts } = thing;
  const next = (facts: ReadonlyArray<CardFact> | undefined) => (
    <Asked among={others} known={[...known, { ids, order, facts }]} asked={asked}>
      {children}
    </Asked>
  );
  return (
    <PluginBoundary key={key} plugin={plugin} instead={next([])}>
      <Facts {...asked}>{next}</Facts>
    </PluginBoundary>
  );
}

/** Draws with all facts: those of Loft itself, and what plugins know. */
export const AllFacts = ({
  own,
  children,
  ...asked
}: FactsAsked & { readonly own: ReadonlyArray<FactGroup>; readonly children: Draw }) => (
  <Asked among={addedTo(usePlugins().contributed, CardFacts)} known={own} asked={asked}>
    {children}
  </Asked>
);

/** The few that count now, in the room of two lines, also as long as nobody knows them. */
export const CountingFacts = ({ facts }: { readonly facts: ReadonlyArray<CardFact> }) => (
  <ul className="flex h-8 min-w-0 flex-1 flex-wrap content-center gap-x-3 overflow-hidden text-xs leading-4 text-muted-foreground">
    {facts.map((fact) => {
      const { id, sign, text, short, end, lines } = fact;
      const Sign = SIGNS[sign];
      const says = short ?? text;
      return (
        <li key={id} className={cn("flex max-w-full items-center gap-1", id === "branch" && "max-w-36")}>
          <Sign aria-hidden className="size-3 shrink-0 text-faint-foreground" />
          <span className={cn("truncate", end === says && toneOf(fact))}>{says}</span>
          {lines !== undefined && <DiffStat {...lines} inline />}
          {end !== undefined && end !== says && fact.tone !== undefined && (
            <span className={cn("shrink-0", toneOf(fact))}>{end}</span>
          )}
        </li>
      );
    })}
  </ul>
);

const LINE = "flex h-5 items-center gap-2 text-xs";

/** All of them, each in its line. */
export const FactLines = ({ groups }: { readonly groups: ReadonlyArray<FactGroup> }) => (
  <ul className="grid gap-1 px-3 py-2.5 text-muted-foreground">
    {groups.flatMap(({ ids, facts, order }) =>
      facts === undefined
        ? ids.map((id) => <li key={`${order} ${id}`} aria-hidden className={LINE} />)
        : facts.map((fact, index) => {
            const { id, sign, text, end, lines } = fact;
            const Sign = SIGNS[sign];
            return (
              <li
                key={`${order} ${id} ${facts.slice(0, index).filter((one) => one.id === id).length}`}
                className={LINE}
              >
                <Sign aria-hidden className="size-3.5 shrink-0 text-faint-foreground" />
                <span className="min-w-0 flex-1 truncate">{text}</span>
                {lines !== undefined && <DiffStat {...lines} inline className="shrink-0" />}
                {end !== undefined && (
                  <span
                    className={cn("max-w-1/2 shrink-0 truncate tabular-nums", toneOf(fact) ?? "text-faint-foreground")}
                  >
                    {end}
                  </span>
                )}
              </li>
            );
          }),
    )}
  </ul>
);
