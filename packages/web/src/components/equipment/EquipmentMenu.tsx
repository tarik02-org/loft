import { detailOf, groupsOf, shortName, useEquipmentChoice } from "@loft/client/choosing/equipmentChoice";
import type { OfThread } from "@loft/client/choosing/equipmentChoice";
import { LEVELS } from "@loft/client/equipment/equipment";
import type { Written } from "@loft/client/equipment/equipment";
import type { EnvironmentId } from "@loft/domain/Environment";
import { SKILL, kindOf } from "@loft/domain/Equipment";
import type { InstanceRef } from "@loft/domain/Equipment";
import { levelIn, saidToPeople } from "@loft/domain/Instance";
import type { Instance, Placed } from "@loft/domain/Instance";
import type * as Settings from "@loft/domain/Settings";
import { Button } from "@loft/ui/button";
import { ComposerControl, ControlRowsContext } from "@loft/ui/ComposerControl";
import { MENTION_ICONS } from "@loft/ui/MentionChip";
import { SearchField, SearchGroup, SearchGroupLabel, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Tip } from "@loft/ui/Tip";
import { Sheet } from "@loft/ui/Sheet";
import { bringsKeyboard, useIsPhone } from "@loft/ui/useIsPhone";
import { MenuSearchInput } from "@loft/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { sourceName } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";
import { CheckIcon, ChevronDownIcon, Settings2Icon } from "lucide-react";
import { useContext, useState } from "react";

import { SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { useConversation } from "#/dock/panel.ts";

interface EquipmentMenuProps {
  /** Where it is brought in: a project, or what will be one. With `ofThread`, as that thread has it. */
  readonly at: Written;
  readonly ofThread?: OfThread;
  readonly settings: Settings.Resolved;
  /** While what was chosen last is on its way. */
  readonly isBusy?: boolean;
  /** Brings it in, or sends it away. */
  readonly onSay: (instance: Instance, isHere: boolean) => void;
  /** The same for an environment, which is chosen beside it. */
  readonly onAttach: (id: EnvironmentId) => void;
  /** On a phone, for where the control is folded away: it can be opened by its command alone. */
  readonly isWithoutControl?: boolean;
}

const iconOf = (ref: InstanceRef) => (kindOf(ref) === SKILL ? MENTION_ICONS.skill : MENTION_ICONS.equipment);
/** What is there to work with, and all that a person can bring in or send away. Environments have a list beside it. */
export function EquipmentMenu({
  at,
  ofThread,
  settings,
  isBusy = false,
  onSay,
  onAttach,
  isWithoutControl = false,
}: EquipmentMenuProps) {
  /** While it is open: what is searched there at first. */
  const [opened, setOpened] = useState<string>();
  const open = opened !== undefined;
  const setOpen = (isOpen: boolean) => {
    setOpened(isOpen ? "" : undefined);
  };
  const { isCurrent } = useConversation();
  const { all, names, others, toggle } = useEquipmentChoice({
    at,
    ofThread,
    settings,
    isCurrent,
    onOpen: setOpened,
    onSay,
    onAttach,
  });
  const isPhone = useIsPhone();
  const isRow = useContext(ControlRowsContext) !== undefined;
  const control = (
    <ComposerControl
      size="xs"
      aria-label={`Equipment: ${names === "" ? "nothing added" : names}${others === 0 ? "" : `, ${others} on`}`}
      title="What agents can use here"
      className="max-w-72"
      rowName="Equipment"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={
        isPhone
          ? () => {
              setOpen(true);
            }
          : undefined
      }
    >
      <MENTION_ICONS.equipment aria-hidden className="size-3" />
      <span className="truncate">{names === "" && !isRow ? "Equipment" : names}</span>
      {others > 0 && (
        <span data-more="" className="shrink-0 text-muted-foreground tabular-nums">
          {names === "" && isRow ? others : `+${others}`}
        </span>
      )}
      <ChevronDownIcon className="size-3.5" />
    </ComposerControl>
  );
  const choices = (
    <Choices
      begins={opened ?? ""}
      all={all}
      ofThread={ofThread}
      saidIn={(instance) => {
        const { level, source } = levelIn(settings, instance);
        return source === undefined ? undefined : `${LEVELS[level]}, from ${sourceName(source)}`;
      }}
      isBusy={isBusy}
      onToggle={toggle}
      onLeave={() => {
        setOpen(false);
      }}
    />
  );
  return isPhone ? (
    <>
      {!isWithoutControl && control}
      <Sheet isWhole open={open} label="Equipment" onOpenChange={setOpen}>
        {choices}
      </Sheet>
    </>
  ) : (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={control} />
      <PopoverPopup padding="none" align="start" side="top" className="w-104 max-w-[calc(100vw-2rem)]">
        {choices}
      </PopoverPopup>
    </Popover>
  );
}

interface ChoicesProps {
  /** What is searched at first. */
  readonly begins: string;
  readonly all: ReadonlyArray<Placed>;
  readonly ofThread: OfThread | undefined;
  /** Which place says how usual something is; nothing if none does. */
  readonly saidIn: (instance: Instance) => string | undefined;
  readonly isBusy: boolean;
  readonly onToggle: (one: Placed) => void;
  readonly onLeave: () => void;
}

function Choices({ begins, all, ofThread, saidIn, isBusy, onToggle, onLeave }: ChoicesProps) {
  const [query, setQuery] = useState(begins);
  const groups = groupsOf(all, query, ofThread);
  const found = groups.flatMap(([, own]) => own);
  return (
    <div className="flex max-h-[inherit] flex-col max-md:min-h-0 max-md:flex-1">
      <SearchList items={found.map(({ instance }) => instance.ref)} words={query} onWords={setQuery} loops>
        <MenuSearchInput
          render={<SearchField />}
          // On a phone it would bring the keyboard over what there is.
          autoFocus={!bringsKeyboard()}
          busy={isBusy}
          aria-label="Search equipment"
          placeholder="Add or remove"
        />
        <SearchRows
          aria-label="Equipment"
          // Around the hidden buttons of its rows, or those below its edge would make the popup scroll too.
          className="relative max-h-80 min-h-0 overflow-y-auto p-1 max-md:max-h-none max-md:flex-1 max-md:px-2"
        >
          {groups.map(([group, own]) => (
            <SearchGroup key={group}>
              <SearchGroupLabel className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                {group}
              </SearchGroupLabel>
              {own.map((one) => {
                const { instance, standing } = one;
                const { ref, problem } = instance;
                const Icon = iconOf(ref);
                const isHere = standing === "here";
                return (
                  <div key={ref} className="group/row flex items-center gap-1">
                    <Tip
                      isBesideList
                      side="right"
                      says={[
                        `${isHere ? "Remove" : "Add"}: ${shortName(instance)}`,
                        saidToPeople(instance),
                        saidIn(instance) ?? "",
                        problem ?? "",
                      ]
                        .filter((line) => line !== "")
                        .join("\n")}
                    >
                      <SearchRow
                        value={ref}
                        aria-checked={isHere}
                        disabled={isBusy}
                        className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-start text-sm max-md:min-h-12 max-md:gap-3 max-md:px-3 max-md:text-base data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                        onClick={() => {
                          onToggle(one);
                        }}
                      >
                        <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
                        <span className="min-w-0 flex-1 truncate">{shortName(instance)}</span>
                        <span
                          className={cn(
                            "max-w-36 shrink-0 truncate text-xs text-muted-foreground",
                            problem !== null && "text-warning-foreground",
                            // What comes under the pointer takes its place, so that the name stays whole.
                            ofThread !== undefined && group !== "In this thread" && "group-hover/row:hidden",
                          )}
                        >
                          {problem === null ? detailOf(one) : "Not working"}
                        </span>
                        <CheckIcon aria-hidden className={cn("size-3.5 shrink-0", !isHere && "invisible")} />
                      </SearchRow>
                    </Tip>
                    {ofThread !== undefined && (
                      <ForProjectButton
                        one={one}
                        isOfThread={group === "In this thread"}
                        isBusy={isBusy}
                        {...ofThread}
                      />
                    )}
                  </div>
                );
              })}
            </SearchGroup>
          ))}
          {found.length === 0 && (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              {all.length === 0 ? "No equipment yet." : "No results"}
            </p>
          )}
        </SearchRows>
      </SearchList>
      <div className="flex shrink-0 items-center gap-1 border-t p-1">
        <SettingsLink
          section="general"
          onClick={onLeave}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-sm px-2 text-sm text-muted-foreground max-md:h-12 max-md:gap-3 max-md:px-4 max-md:text-base outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
        >
          <Settings2Icon aria-hidden className="size-4" />
          Equipment settings
        </SettingsLink>
      </div>
    </div>
  );
}

interface ForProjectButtonProps extends OfThread {
  readonly one: Placed;
  /** Whether only the thread has it. */
  readonly isOfThread: boolean;
  readonly isBusy: boolean;
}

/** Beside a row, which is for the thread: the same for all threads of the project, on purpose. */
function ForProjectButton({
  one: { instance, standing },
  isOfThread,
  words,
  isBusy,
  forProject,
}: ForProjectButtonProps) {
  const { ref } = instance;
  // What only the thread sent away, the others still have.
  if (standing === "away" && words.some((word) => word.ref === ref)) {
    return null;
  }
  const isHere = standing === "here";
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      disabled={isBusy}
      aria-label={`${isHere && !isOfThread ? "Remove from" : "Add to"} the project: ${shortName(instance)}`}
      className={cn(
        "shrink-0 font-normal",
        // Of the others it is seldom wanted, and would be a wall of the same words.
        !isOfThread && "not-group-hover/row:not-focus-visible:sr-only pointer-coarse:not-sr-only",
      )}
      onClick={() => {
        if (isOfThread) {
          forProject.share(ref);
        } else {
          forProject.say(ref, !isHere);
        }
      }}
    >
      {isHere && !isOfThread ? "Remove from project" : "Add to project"}
    </Button>
  );
}
