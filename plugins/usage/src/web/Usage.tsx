import type { ModelId } from "@loft/domain/Model";
import { vendorOf } from "@loft/domain/Model";
import { settingsParts } from "@loft/domain/SettingsPart";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { NOTHING_SPENT, addSpent, tokensOf } from "@loft/domain/Usage";
import type { Spent } from "@loft/domain/Usage";
import { useModels, useProjects } from "@loft/plugin/client/known";
import { useView } from "@loft/plugin/client/view";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Choice } from "@loft/ui/Choice";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Tip } from "@loft/ui/Tip";
import { Empty, Note, Unread } from "@loft/ui/notes";
import { Outline, OutlineBar } from "@loft/ui/Outline";
import { RowsToCome } from "@loft/ui/SettingsOutline";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { useToday } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Schema from "effect/Schema";
import { capitalize } from "effect/String";
import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { MakerMark } from "@loft/ui/MakerMark";
import { dayHere } from "@loft/utils/wallClock";

import { useDaysSpent } from "../client/days.ts";
import { useLimits, useShownLimits } from "../client/limits.tsx";
import { eachDay, partsBy, partsByTree } from "../client/usageParts.ts";
import type { Part, TreePart } from "../client/usageParts.ts";
import { LimitsSection } from "./LimitsSection.tsx";
import { costOf, shortTokens, spentLabel } from "@loft/domain/usageWords";

const Range = Schema.Literals(["7", "30", "90"]);

const dayName = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

const PARTS = settingsParts({
  byProject: { title: "By project" },
  byModel: { title: "By model" },
});

/** What is left, and what agents used and cost. A search finds it by the name of the page, and asks the server nothing. */
export const Usage = () => (useIsSearched() ? null : <Shown />);

/** Nothing is drawn before it is known whether there are limits, as those are on top. */
function Shown() {
  const { data, error } = useLimits();
  const limits = useShownLimits(data);
  return (
    <>
      {limits.length > 0 && <LimitsSection known={data} />}
      <DaysSpent isWaiting={data === undefined && error === null} isAlone={limits.length === 0} />
    </>
  );
}

/** By day, project and model. */
function DaysSpent({ isWaiting, isAlone }: { readonly isWaiting: boolean; readonly isAlone: boolean }) {
  const projects = useProjects();
  const models = useModels();
  const goTo = useGoTo();
  const start = useStart();
  const [range, setRange] = useView("range", Range, "30");
  const today = dayHere(useToday());
  const { data: spent, error } = useDaysSpent(Number(range), today);
  const head = {
    // Below something else it needs its title.
    id: isAlone ? null : "used",
    title: "Usage",
    description: "What agents used, at the prices of their models.",
    more: "Deleted threads are included, and forks are counted once.",
    action: (
      <Choice
        label="Period"
        size="sm"
        options={Range.literals.map((days) => ({ id: days, name: `${days} days` }))}
        value={range}
        onChange={setRange}
      />
    ),
  };
  if (spent === undefined || isWaiting) {
    return error === null ? <DaysToCome head={head} /> : <Unread error={error} />;
  }
  const calledSo = (id: ModelId) => {
    const model = models.find((one) => one.id === id);
    return model === undefined ? id : `${model.name} · ${model.provider}`;
  };
  const vendors = new Map(
    spent.map(({ model }): [string, string] => [
      model,
      models.find(({ id }) => id === model)?.vendor ?? vendorOf({ id: model }),
    ]),
  );
  const total = spent.reduce((sum: Spent, day) => addSpent(sum, day), NOTHING_SPENT);
  return (
    <>
      <SettingsSection {...head}>
        <div className={FIGURES}>
          <Figure name="Cost" value={capitalize(costOf(total))} isSum={total.cost !== null} />
          <Figure name="Read" value={shortTokens(total.input + total.cacheWrite)} />
          <Figure name="From the cache" value={shortTokens(total.cacheRead)} />
          <Figure name="Written" value={shortTokens(total.output)} />
        </div>
        <Days days={eachDay(spent, today, Number(range))} />
        {total.unpriced > 0 && (
          <div className="px-3 py-3 sm:px-4">
            <Note tone="quiet">
              {shortTokens(total.unpriced)} tokens are of models without a known price, and are not in the cost. Say it
              in{" "}
              <button
                type="button"
                className="cursor-pointer rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  start(goTo.settings("apis"));
                }}
              >
                Providers
              </button>
              , and it counts from then on.
            </Note>
          </div>
        )}
      </SettingsSection>
      <Parts part={PARTS.byProject} parts={partsByTree(spent, projects)} />
      <Parts
        part={PARTS.byModel}
        parts={partsBy(spent, ({ model }) => model, calledSo)}
        markOf={(key) => {
          const vendor = vendors.get(key);
          return vendor !== undefined && <MakerMark vendor={vendor} />;
        }}
      />
    </>
  );
}

const FIGURES = "grid grid-cols-2 gap-4 px-3 py-4 sm:grid-cols-4 sm:px-4";

/** The outline of it, while the server counts. */
const DaysToCome = ({ head }: { readonly head: Omit<ComponentProps<typeof SettingsSection>, "children"> }) => (
  <Outline hasWords className="flex flex-col gap-8 max-md:gap-5">
    <SettingsSection {...head}>
      <div className={FIGURES}>
        {["Cost", "Read", "From the cache", "Written"].map((name) => (
          <Figure key={name} name={name} value={<OutlineBar letters={7} className="breathes my-2.5" />} />
        ))}
      </div>
      <div aria-hidden className="breathes flex h-36 items-end gap-px px-3 pb-7 sm:px-4">
        {Array.from({ length: 30 }, (_, day) => (
          <span
            key={day}
            className="flex-1 rounded-t-xs bg-foreground/8"
            style={{ height: `${22 + ((day * 37) % 61)}%` }}
          />
        ))}
      </div>
    </SettingsSection>
    <SettingsSection {...PARTS.byProject}>
      <RowsToCome />
    </SettingsSection>
    <SettingsSection {...PARTS.byModel}>
      <RowsToCome hasDetail={false} />
    </SettingsSection>
  </Outline>
);

interface FigureProps {
  readonly name: string;
  readonly value: ReactNode;
  /** Words in its place are as quiet as words. */
  readonly isSum?: boolean;
}

const Figure = ({ name, value, isSum = true }: FigureProps) => (
  <div className="grid gap-0.5">
    <span className="text-xs text-muted-foreground">{name}</span>
    <span className={isSum ? "text-lg font-semibold tabular-nums" : "text-sm/7 text-muted-foreground"}>{value}</span>
  </div>
);

/** A bar for each day: its cost, or its tokens where no price is known at all. */
function Days({ days }: { readonly days: ReadonlyArray<Part> }) {
  const isPriced = days.some(({ spent }) => (spent.cost ?? 0) > 0);
  const sizeOf = (spent: Spent) => (isPriced ? (spent.cost ?? 0) : tokensOf(spent));
  const most = Math.max(...days.map(({ spent }) => sizeOf(spent)));
  const [first, last] = [days[0], days.at(-1)];
  return (
    <div className="px-3 pt-4 pb-3 sm:px-4">
      <div role="img" aria-label={isPriced ? "Cost by day" : "Tokens by day"} className="flex h-28 items-end gap-px">
        {days.map(({ name, spent }) => (
          <Tip
            key={name}
            says={`${dayName.format(Date.parse(name))}: ${tokensOf(spent) === 0 ? "nothing" : spentLabel(spent)}`}
          >
            <div className="group flex h-full flex-1 items-end">
              <div
                className={cn(
                  "w-full rounded-t-xs",
                  sizeOf(spent) === 0 ? "bg-muted-foreground/20" : "bg-primary/70 group-hover:bg-primary",
                )}
                style={{ height: sizeOf(spent) === 0 ? 1 : `max(${(sizeOf(spent) / most) * 100}%, 3px)` }}
              />
            </div>
          </Tip>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-2xs text-muted-foreground">
        <span>{first !== undefined && dayName.format(Date.parse(first.name))}</span>
        <span>{last !== undefined && dayName.format(Date.parse(last.name))}</span>
      </div>
    </div>
  );
}

interface PartsProps {
  /** What is drawn before one, by its key. */
  readonly markOf?: (key: string) => ReactNode;
  readonly part: SettingsPart;
  readonly parts: ReadonlyArray<Part & Partial<TreePart>>;
}

const Parts = ({ part, parts, markOf }: PartsProps) => (
  <SettingsSection {...part}>
    {parts.length === 0 && <Empty>No usage yet.</Empty>}
    {parts.map((one) => (
      <PartRow key={one.key} mark={markOf?.(one.key)} part={one} />
    ))}
  </SettingsSection>
);

const Amount = ({ spent }: { readonly spent: Spent }) => (
  <span className="grid shrink-0 grid-cols-[auto_6.5rem] gap-3 text-end text-xs tabular-nums">
    <span className="text-muted-foreground">{shortTokens(tokensOf(spent))} tokens</span>
    <span>{costOf(spent)}</span>
  </span>
);

interface PartRowProps {
  readonly part: Part & Partial<TreePart>;
  readonly mark?: ReactNode;
}

function PartRow({ part: { name, spent, inside = NOTHING_INSIDE }, mark }: PartRowProps) {
  const [isOpen, setOpen] = useState(false);
  return (
    <SettingsRow
      id={null}
      title={name}
      mark={mark}
      description={
        inside.length > 0 && (
          <button
            type="button"
            aria-expanded={isOpen}
            className="flex cursor-pointer items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              setOpen(!isOpen);
            }}
          >
            <FoldChevron isOpen={isOpen} className="size-3" />
            What is inside
          </button>
        )
      }
      control={<Amount spent={spent} />}
    >
      <Fold open={isOpen}>
        <ul className="grid max-h-80 gap-1.5 overflow-y-auto pt-2 ps-4 text-xs">
          {inside.map((one) => (
            <li key={one.key} className="flex items-baseline justify-between gap-4">
              <span className="min-w-0 truncate text-muted-foreground">{one.name}</span>
              <Amount spent={one.spent} />
            </li>
          ))}
        </ul>
      </Fold>
    </SettingsRow>
  );
}
const NOTHING_INSIDE: ReadonlyArray<Part> = [];
