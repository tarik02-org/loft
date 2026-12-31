import { forbiddenBy } from "@loft/client/models/forbidden";
import { rateLabel } from "@loft/client/models/modelFacts";
import { shortTokens } from "@loft/domain/usageWords";
import { useModels } from "@loft/client/queries/lists";
import { priceAt } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import type { LimitOf } from "@loft/plugin/client/ModelLimits";
import { MakerMark } from "@loft/ui/MakerMark";
import { Sheet } from "@loft/ui/Sheet";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { CheckIcon, HistoryIcon, SearchIcon, SlidersHorizontalIcon, StarIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { LevelPicker } from "#/components/levels/LevelPicker.tsx";
import type { LevelChoice } from "@loft/client/choosing/levelNow";
import { LimitsOfModels, nearlyUsed } from "#/components/models/LimitsOfModels.tsx";
import { EngineMark, ProfileSpeed, ProviderMark, speedMarks } from "#/components/models/marks.tsx";
import { useModelOptions } from "@loft/client/choosing/modelOptions";
import { useLastModels } from "@loft/client/choosing/useModelChoice";
import { FAVORITES, PROFILES, rowOf, USUALLY, usePicking } from "@loft/client/choosing/picking";
import type { Opened, Picked } from "@loft/client/choosing/picking";
import { OPTION, OptionRow, OptionValue } from "#/components/phone/OptionRow.tsx";

const LAST = "last used";

interface ModelSheetProps extends Picked {
  /** Nothing while it is closed. */
  readonly opened: Opened | undefined;
  readonly onOpenChange: (open: boolean) => void;
  /** What the choice brings about. */
  readonly footer?: ReactNode;
  /** How far the agent goes, where that is chosen beside the model. */
  readonly level?: LevelChoice | undefined;
}

/**
 * The models on a phone, with all that is chosen for the one there is: whose they are at the side, those in the middle,
 * what it works with below that, and the search under the thumb.
 */
export const ModelSheet = ({ opened, onOpenChange, ...props }: ModelSheetProps) => (
  <Sheet isWhole open={opened !== undefined} label="Models" onOpenChange={onOpenChange}>
    <LimitsOfModels>
      {(limitOf) => (
        <Models
          {...props}
          limitOf={limitOf}
          opened={opened ?? USUALLY}
          onLeave={() => {
            onOpenChange(false);
          }}
        />
      )}
    </LimitsOfModels>
  </Sheet>
);

interface ModelsProps extends Omit<ModelSheetProps, "opened" | "onOpenChange"> {
  readonly opened: Opened;
  readonly limitOf: LimitOf;
  /** Somebody goes to the settings from it. */
  readonly onLeave: () => void;
}

function Models({ footer, level, opened, limitOf, onLeave, ...picked }: ModelsProps) {
  const { profiles, settings, models: offered, current, profile } = picked;
  const picking = usePicking({ ...picked, begins: opened.words });
  const { group, show, query, setQuery, searching, vendors, isFavorite, severalProviders, providersOf } = picking;
  const all = useModels();
  const last = useLastModels();
  const [isFinding, setIsFinding] = useState(opened.words !== "");
  const field = useRef<HTMLInputElement>(null);
  const isLast = !searching && group === LAST;
  const models = isLast
    ? last.flatMap((id) => picking.models.find((model) => rowOf(model) === id) ?? [])
    : picking.isProfiles
      ? []
      : picking.inGroup;
  const missing = searching
    ? forbiddenBy(settings, all, offered).filter(({ model }) =>
        SearchWords.areIn(`${model.name} ${model.id}`, SearchWords.of(query)),
      )
    : [];
  const leave = () => {
    setQuery("");
    setIsFinding(false);
    field.current?.blur();
  };
  /** Whose it is, where one could wonder, and what it takes, where it is one of many. */
  const about = (model: Model) => {
    const selected = picking.isChosen(model) && current !== undefined;
    const { facts, provider } = selected ? current : model;
    const { window } = facts;
    const price = priceAt(facts, selected ? (picked.byHand.speed ?? "normal") : "normal");
    const own = severalProviders && providersOf(model).size === 1 ? [provider] : [];
    const isAmongMany = searching || (group !== FAVORITES && group !== LAST);
    return [
      ...own,
      ...(isAmongMany && window !== null ? [shortTokens(window)] : []),
      ...(isAmongMany && price !== null ? [rateLabel(price)] : []),
    ].join(" · ");
  };
  const heading =
    group === FAVORITES
      ? picking.hasFavorites
        ? "Favorites"
        : "Models"
      : group === LAST
        ? "Last used"
        : group === PROFILES
          ? "Profiles"
          : group;
  return (
    <>
      <div className="flex min-h-0 flex-1">
        {!isFinding && (
          <div
            role="toolbar"
            aria-label="Makers"
            aria-orientation="vertical"
            className="flex w-14 shrink-0 flex-col gap-1 overflow-y-auto border-e border-edge px-1.5 pb-6 bars-none mask-b-from-[calc(100%-1.5rem)]"
          >
            <RailButton label="Favorites" isHere={group === FAVORITES} onPress={() => show(FAVORITES)}>
              <StarIcon aria-hidden className="size-5" />
            </RailButton>
            {last.length > 0 && (
              <RailButton label="Last used" isHere={group === LAST} onPress={() => show(LAST)}>
                <HistoryIcon aria-hidden className="size-5" />
              </RailButton>
            )}
            {profiles.length > 0 && (
              <RailButton label="Profiles" isHere={group === PROFILES} onPress={() => show(PROFILES)}>
                <SlidersHorizontalIcon aria-hidden className="size-5" />
              </RailButton>
            )}
            {vendors.map((vendor) => (
              <RailButton key={vendor} label={vendor} isHere={group === vendor} onPress={() => show(vendor)}>
                <MakerMark vendor={vendor} className="size-5.5" />
              </RailButton>
            ))}
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col px-1.5">
          {!searching && <h2 className="px-2.5 pt-1 pb-1.5 text-sm font-medium text-muted-foreground">{heading}</h2>}
          <ul
            aria-label="Models"
            className={cn(
              "min-h-0 flex-1 overflow-y-auto overscroll-y-contain pb-4",
              // The best of what is found is next to where it is written.
              searching && "flex flex-col-reverse pb-0",
            )}
          >
            {picking.shownProfiles.map((one) => (
              <Row
                key={rowOf(one)}
                mark={<SlidersHorizontalIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />}
                speed={<ProfileSpeed model={picking.modelOf(one)} speed={one.speed} />}
                name={one.name}
                about={picking.modelOf(one)?.name ?? one.model}
                isChosen={picking.isChosen(one)}
                onPick={() => {
                  picking.pick(one);
                  leave();
                }}
              />
            ))}
            {models.map((model) => (
              <Row
                key={rowOf(model)}
                mark={<MakerMark vendor={model.vendor} className="size-5" />}
                name={model.name}
                about={about(model)}
                nearlyUsed={nearlyUsed(limitOf(model.id))}
                isOlder={model.superseded}
                isChosen={picking.isChosen(model)}
                star={{
                  isOn: isFavorite(model),
                  toggle: () => {
                    picking.toggleFavorite(model);
                  },
                }}
                onPick={() => {
                  picking.pick(model);
                  leave();
                }}
              />
            ))}
            {missing.map(({ model, by }) => (
              <Row
                key={rowOf(model)}
                mark={<MakerMark vendor={model.vendor} className="size-5 opacity-50" />}
                name={model.name}
                about={`Not allowed here by ${by}`}
                isMissing
                isChosen={false}
              />
            ))}
            {models.length + picking.shownProfiles.length + missing.length === 0 && (
              <li className="p-4 text-center text-muted-foreground">No results</li>
            )}
          </ul>
          {!isFinding && (
            <section aria-label="Options" className="max-h-2/3 shrink-0 overflow-y-auto overscroll-y-contain pe-1">
              <h2 className="truncate px-1 pt-2 pb-1.5 text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">Options</span>
                {(profile ?? current) !== undefined && ` · ${(profile ?? current)?.name ?? ""}`}
              </h2>
              <div className="divide-y divide-edge border border-edge bg-card empty:hidden *:data-footer:empty:hidden">
                <div data-footer="" className="[&_.text-xs]:text-sm [&>div]:border-t-0">
                  {footer}
                </div>
                <Options {...picked} picking={picking} isAtAgent={opened.at === "agent"} />
                {level !== undefined && (
                  <LevelPicker
                    {...level}
                    className={OPTION}
                    end={(now) => <OptionValue>{now}</OptionValue>}
                    isOpenAtFirst={opened.at === "level"}
                    onLeave={onLeave}
                  />
                )}
              </div>
            </section>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 px-3 pt-2">
        <label className="flex h-12 min-w-0 flex-1 cursor-text items-center gap-2.5 rounded-(--control-radius) bg-secondary px-3 has-focus-visible:ring-2 has-focus-visible:ring-ring">
          <SearchIcon aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
          <input
            ref={field}
            type="text"
            enterKeyHint="search"
            autoComplete="off"
            aria-label="Search models"
            placeholder="Search"
            value={query}
            className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-placeholder"
            onFocus={() => {
              setIsFinding(true);
            }}
            onChange={({ currentTarget }) => {
              setQuery(currentTarget.value);
            }}
          />
          {query !== "" && (
            <Button
              size="icon"
              variant="ghost-muted"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                field.current?.focus();
              }}
            >
              <XIcon />
            </Button>
          )}
        </label>
        {isFinding && (
          <Button variant="ghost" className="h-12 text-base text-link" onClick={leave}>
            Cancel
          </Button>
        )}
      </div>
    </>
  );
}

/** What the model there is works with. */
interface OptionsProps extends Picked {
  readonly picking: ReturnType<typeof usePicking>;
  /** Whether the agents are open at first. */
  readonly isAtAgent: boolean;
}

function Options({ picking, isAtAgent, ...picked }: OptionsProps) {
  const { effort, speed, context, cache, engine, provider } = useModelOptions(picked, picking);
  if (picked.profile !== undefined) {
    return null;
  }
  return (
    <>
      {effort !== undefined && effort.options.length > 1 && <OptionRow {...effort} />}
      {speed !== undefined && <OptionRow {...speed} {...speedMarks(speed)} />}
      {context !== undefined && <OptionRow {...context} />}
      {cache !== undefined && <OptionRow {...cache} />}
      {engine !== undefined && (
        <OptionRow
          {...engine}
          mark={engine.value !== undefined && <EngineMark engine={engine.value} />}
          markOf={(id) => <EngineMark engine={id} />}
          isOpenAtFirst={isAtAgent}
        />
      )}
      {provider !== undefined && <OptionRow {...provider} markOf={(id) => <ProviderMark provider={id} />} />}
    </>
  );
}

interface RailButtonProps {
  readonly label: string;
  readonly isHere: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

const RailButton = ({ label, isHere, onPress, children }: RailButtonProps) => (
  <button
    type="button"
    aria-label={label}
    aria-pressed={isHere}
    className={cn(
      "flex h-11 shrink-0 cursor-pointer items-center justify-center rounded-(--control-radius) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
      isHere ? "bg-chosen" : "text-muted-foreground active:bg-accent",
    )}
    onClick={onPress}
  >
    {children}
  </button>
);

interface RowProps {
  readonly mark: ReactNode;
  readonly name: string;
  readonly speed?: ReactNode;
  readonly about: string;
  /** How much of its limit is used, where that is nearly all. */
  readonly nearlyUsed?: string | undefined;
  readonly isOlder?: boolean;
  /** Whether it cannot be chosen. */
  readonly isMissing?: boolean;
  readonly isChosen: boolean;
  readonly star?: { readonly isOn: boolean; readonly toggle: () => void };
  readonly onPick?: () => void;
}

const Row = ({
  mark,
  name,
  speed,
  about,
  nearlyUsed: used,
  isOlder = false,
  isMissing = false,
  isChosen,
  star,
  onPick,
}: RowProps) => (
  <li className={cn("flex shrink-0 items-center rounded-(--control-radius)", isChosen && "bg-chosen")}>
    <button
      type="button"
      disabled={isMissing}
      aria-current={isChosen ? true : undefined}
      className="flex min-h-13 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-(--control-radius) py-1 ps-2.5 pe-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset enabled:active:bg-accent disabled:cursor-default"
      onClick={onPick}
    >
      {mark}
      <span className="min-w-0 flex-1">
        <span className={cn("flex items-center gap-2 text-base", isMissing && "text-faint-foreground")}>
          <span className="min-w-0 truncate">{name}</span>
          {speed}
          {isOlder && (
            <span className="shrink-0 rounded-(--control-radius) bg-secondary px-1.5 text-xs leading-5 text-muted-foreground">
              Older
            </span>
          )}
          {used !== undefined && <span className="shrink-0 text-sm text-warning-foreground tabular-nums">{used}</span>}
        </span>
        {about !== "" && (
          <span
            className={cn(
              "block truncate text-sm tabular-nums",
              isMissing ? "text-warning-foreground" : "text-faint-foreground",
            )}
          >
            {about}
          </span>
        )}
      </span>
      {isChosen && <CheckIcon aria-hidden className="size-5 shrink-0 text-link" />}
    </button>
    {star !== undefined && (
      <button
        type="button"
        aria-label={star.isOn ? `Remove ${name} from favorites` : `Add ${name} to favorites`}
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-(--control-radius) outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent"
        onClick={star.toggle}
      >
        <StarIcon
          aria-hidden
          className={cn("size-4.5", star.isOn ? "fill-current text-warning" : "text-faint-foreground")}
        />
      </button>
    )}
  </li>
);
