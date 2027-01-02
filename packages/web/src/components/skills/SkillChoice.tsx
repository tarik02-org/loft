import type { EntityScope } from "@loft/domain/EntityScope";
import type { Reason } from "@loft/utils/Reason";
import { useSkills } from "@loft/client/queries/lists";
import { useSkillFiles } from "@loft/client/queries/skills";
import { isSkillName } from "@loft/domain/Skill";
import type { ChooseSkills, OfferId, Skill, SkillName, SkillOffer, SkillPlace } from "@loft/domain/Skill";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { useClosedByBack } from "@loft/ui/closing";
import { ModalView } from "@loft/ui/dialogs";
import { Input } from "@loft/ui/input";
import { Label } from "@loft/ui/label";
import { Failed, Note } from "@loft/ui/notes";
import { useIsOneColumn } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as Slug from "@loft/utils/Slug";
import { ChevronRightIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";

import { EntityScopeField } from "#/components/settings/EntityScopeField.tsx";
import { Remarks, SkillBrowser } from "#/components/skills/SkillBrowser.tsx";
import { SkillChanges } from "#/components/skills/SkillChanges.tsx";
import { SkillScreen } from "#/components/skills/SkillScreen.tsx";
import { NewerTick, TakeTick } from "#/components/skills/SkillTicks.tsx";
import { choosablesOf, chosenIn, NO_TICKS, sayChosen, titleOf, toggled } from "#/components/skills/choosables.ts";
import type { Choosable, Ticks } from "#/components/skills/choosables.ts";

export const CHOICE_DESCRIPTION =
  "Agents follow a skill and may run its programs, and can use it as soon as it is imported unless settings say otherwise. Read it first: Loft imports exactly what you see here.";
/** On a phone as high as it may be, so that it stays so from the list to one skill and back. */
export const CHOICE_DIALOG = "max-sm:row-start-1 max-sm:row-end-3 max-sm:h-full sm:max-w-5xl";
/** As high while a place is looked at as with all that is there. */
export const CHOICE_BOX = "sm:h-136 sm:grid-cols-[15rem_minmax(0,1fr)]";

interface SkillChoiceProps {
  /** Instead of how many there are. */
  readonly title?: string;
  readonly offer: SkillOffer;
  /** Nowhere for an upload. */
  readonly place: SkillPlace | undefined;
  /** The one of those here that is shown first. */
  readonly wanted?: SkillName | undefined;
  readonly isBusy: boolean;
  readonly error: Reason | null;
  /** What the button says that leaves it. */
  readonly closing: string;
  readonly onChoose: (chosen: ChooseSkills) => void;
  readonly onClose: () => void;
}

/**
 * What a place has and what is here of it: all that is ticked is here afterwards. Where a dialog has one column, it is the
 * list, or one skill of it with a way back.
 */
export function SkillChoice({
  title,
  offer,
  place,
  wanted,
  isBusy,
  error,
  closing,
  onChoose,
  onClose,
}: SkillChoiceProps) {
  const known = useSkills();
  const [scope, setScope] = useState<EntityScope>({});
  const all = choosablesOf(offer, place, known);
  const usable = all.filter(({ taken, found }) => taken === undefined && found?.problems.length === 0);
  const isFirst = all.every(({ taken }) => taken === undefined);
  const [ticks, setTicks] = useState<Ticks>(() =>
    isFirst && usable.length === 1 ? { ...NO_TICKS, added: new Set(usable.map(({ folder }) => folder)) } : NO_TICKS,
  );
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const first = wanted === undefined ? undefined : all.find(({ taken }) => taken?.name === wanted);
  const [shown, setShown] = useState((first ?? all[0])?.folder);
  const current = all.find(({ folder }) => folder === shown) ?? all[0];
  const isOneColumn = useIsOneColumn();
  const [isOpen, setIsOpen] = useState(first !== undefined);
  // One that is not there any more by now leads back to the list.
  const opened = isOneColumn && isOpen ? all.find(({ folder }) => folder === shown) : undefined;
  const isAway = opened !== undefined;
  const back = () => {
    setIsOpen(false);
  };
  useClosedByBack(isAway, back);
  const row = useRef<HTMLButtonElement>(null);
  /** How far the list was scrolled as somebody left it. */
  const left = useRef<number>(undefined);
  useLayoutEffect(() => {
    if (isAway || left.current === undefined) {
      return;
    }
    const scroller = scrollerOf(row.current);
    if (scroller !== null) {
      scroller.scrollTop = left.current;
    }
    row.current?.focus({ preventScroll: true });
    left.current = undefined;
  }, [isAway]);

  const nameFor = (one: Choosable) => names.get(one.folder) ?? Slug.of(titleOf(one));
  const adding = usable.filter(({ folder }) => ticks.added.has(folder));
  const wrong = (one: Choosable): string | undefined => {
    const name = nameFor(one);
    if (!isSkillName(name)) {
      return "Use lowercase letters, digits and single hyphens";
    }
    const isLeaving = all.some(({ folder, taken }) => taken?.name === name && ticks.dropped.has(folder));
    if (!isLeaving && known.some((skill) => skill.name === name)) {
      return "A skill with this name already exists. Choose another name.";
    }
    return adding.some((other) => other.folder !== one.folder && nameFor(other) === name)
      ? "Another selected skill has this name"
      : undefined;
  };
  const chosen = chosenIn(all, ticks, (folder) => {
    const one = usable.find((other) => other.folder === folder);
    const name = one && nameFor(one);
    return name !== undefined && isSkillName(name) ? name : undefined;
  });
  const isNothing = chosen.add.length + chosen.update.length + chosen.remove.length === 0;
  const isReady = !isNothing && adding.every((one) => wrong(one) === undefined);
  /** Whoever ticks one sees what it is. */
  const tick = (kind: keyof Ticks, folder: string) => {
    setTicks({ ...ticks, [kind]: toggled(ticks[kind], folder) });
    setShown(folder);
  };
  const naming = (one: Choosable) => (
    <Naming
      name={nameFor(one)}
      problem={wrong(one)}
      onName={(name) => {
        setNames(new Map([...names, [one.folder, name]]));
      }}
    />
  );

  if (opened !== undefined) {
    return (
      <SkillScreen
        key={opened.folder}
        one={opened}
        offer={offer.id}
        ticks={ticks}
        naming={naming(opened)}
        onTick={(kind) => {
          tick(kind, opened.folder);
        }}
        onBack={back}
      />
    );
  }
  return (
    <ModalView
      title={title ?? (offer.skills.length === 1 ? "One skill found" : `${offer.skills.length} skills found`)}
      description={CHOICE_DESCRIPTION}
      className={CHOICE_BOX}
      error={isOneColumn ? null : error}
      closing={closing}
      actions={
        <>
          <Button
            isBusy={isBusy}
            disabled={!isReady}
            onClick={() => {
              onChoose({ offerId: offer.id, ...chosen, ...scope });
            }}
          >
            {isFirst ? (chosen.add.length > 1 ? `Import ${chosen.add.length} skills` : "Import") : sayChosen(chosen)}
          </Button>
          {/* A long list would have it out of sight. */}
          {isOneColumn && <Failed error={error} />}
        </>
      }
      onClose={onClose}
    >
      <div className="flex min-h-0 flex-col gap-2">
        {adding.length > 0 && (
          <div className="grid gap-2">
            {!isFirst && <p className="font-medium">New skills</p>}
            <EntityScopeField value={scope} onChange={setScope} />
          </div>
        )}
        {isFirst && usable.length > 1 && (
          <Button
            size="xs"
            variant="ghost-muted"
            className="self-start"
            onClick={() => {
              const isAll = adding.length === usable.length;
              setTicks({ ...ticks, added: new Set(isAll ? [] : usable.map(({ folder }) => folder)) });
            }}
          >
            {adding.length === usable.length ? "Select none" : "Select all"}
          </Button>
        )}
        <ul aria-label="Skills" className="min-h-0 sm:overflow-y-auto">
          {all.map((one) => (
            <Row
              key={one.folder}
              one={one}
              ticks={ticks}
              isShown={!isOneColumn && one === current}
              leadsOn={isOneColumn}
              // Beside the list it is said where somebody writes the name.
              problem={isOneColumn && adding.includes(one) ? wrong(one) : undefined}
              title={one === current ? row : undefined}
              onTick={(kind) => {
                tick(kind, one.folder);
              }}
              onShow={(button) => {
                setShown(one.folder);
                if (isOneColumn) {
                  left.current = scrollerOf(button)?.scrollTop ?? 0;
                  setIsOpen(true);
                }
              }}
            />
          ))}
        </ul>
      </div>
      {!isOneColumn && current !== undefined && (
        <div key={current.folder} className="grid min-h-0 min-w-0 content-start gap-3 overflow-y-auto sm:pe-2">
          {current.found === undefined ? (
            <Note tone="warning">This skill is no longer at its source. Your copy stays.</Note>
          ) : (
            <>
              <p className="wrap-anywhere text-muted-foreground">{current.found.description || current.folder}</p>
              <Remarks problems={current.found.problems} notes={current.found.notes} />
            </>
          )}
          {current.taken === undefined ? (
            current.found?.problems.length === 0 && (
              <>
                {naming(current)}
                <SkillBrowser files={current.found.files} offer={offer.id} />
              </>
            )
          ) : (
            <Taken skill={current.taken} newer={current.isNewer ? current.found : undefined} offer={offer.id} />
          )}
        </div>
      )}
    </ModalView>
  );
}

const scrollerOf = (element: Element | null) => element?.closest("[data-slot=scroll-area-viewport]") ?? null;

interface NamingProps {
  readonly name: string;
  readonly problem: string | undefined;
  readonly onName: (name: string) => void;
}

const Naming = ({ name, problem, onName }: NamingProps) => (
  <>
    <Label className="flex items-center gap-2">
      <span className="shrink-0">Import as</span>
      <Input
        autoComplete="off"
        value={name}
        aria-invalid={problem !== undefined}
        onChange={({ currentTarget }) => {
          onName(currentTarget.value);
        }}
      />
    </Label>
    {problem !== undefined && <p className="text-xs text-error-foreground">{problem}</p>}
  </>
);

interface RowProps {
  readonly one: Choosable;
  readonly ticks: Ticks;
  readonly isShown: boolean;
  /** Whether what is in it comes in the place of the list. */
  readonly leadsOn: boolean;
  readonly problem: string | undefined;
  readonly title: Ref<HTMLButtonElement> | undefined;
  readonly onTick: (kind: keyof Ticks) => void;
  readonly onShow: (button: HTMLButtonElement) => void;
}

function Row({ one, ticks, isShown, leadsOn, problem, title, onTick, onShow }: RowProps) {
  const { folder, found, taken, isNewer } = one;
  const isBroken = taken === undefined && (found?.problems.length ?? 0) > 0;
  return (
    <li
      className={cn("rounded-md max-sm:relative max-sm:has-[button:active]:bg-accent sm:px-2", isShown && "bg-accent")}
    >
      <div className="flex items-center gap-2 max-sm:gap-0">
        {/* A finger needs more than the box, and all else of the row leads on. */}
        <TakeTick
          className="contents max-sm:relative max-sm:z-1 max-sm:flex max-sm:h-12 max-sm:w-10 max-sm:shrink-0 max-sm:cursor-pointer max-sm:items-center"
          one={one}
          ticks={ticks}
          onTick={() => {
            onTick(taken === undefined ? "added" : "dropped");
          }}
        />
        <Tip says={folder}>
          <button
            ref={title}
            type="button"
            aria-current={isShown}
            className={cn(
              "min-w-0 flex-1 cursor-pointer truncate py-1.5 text-start outline-none focus-visible:underline max-sm:text-base max-sm:after:absolute max-sm:after:inset-0",
              isBroken && "text-error-foreground",
            )}
            onClick={({ currentTarget }) => {
              onShow(currentTarget);
            }}
          >
            {titleOf(one)}
          </button>
        </Tip>
        {taken !== undefined && found === undefined && (
          <span className="shrink-0 text-xs text-warning-foreground max-sm:text-sm">Missing</span>
        )}
        {leadsOn && <ChevronRightIcon aria-hidden className="ms-2 size-4 shrink-0 text-muted-foreground" />}
      </div>
      {problem !== undefined && <p className="ps-10 pb-2 text-xs text-error-foreground">{problem}</p>}
      {isNewer && (
        <NewerTick
          className="flex w-fit cursor-pointer items-center gap-2 pb-1.5 ps-5.5 text-xs text-muted-foreground max-sm:relative max-sm:z-1 max-sm:h-10 max-sm:gap-3 max-sm:ps-10 max-sm:pe-3 max-sm:pb-2 max-sm:text-sm"
          one={one}
          ticks={ticks}
          onTick={() => {
            onTick("updated");
          }}
        >
          Newer version
        </NewerTick>
      )}
    </li>
  );
}

interface TakenProps {
  readonly skill: Skill;
  /** What is there now, if it is another version. */
  readonly newer: Choosable["found"];
  readonly offer: OfferId;
}

/** One that is here: what it has in it, or what a newer version of it changes. */
function Taken({ skill: { name, current }, newer, offer }: TakenProps) {
  const { data, error } = useSkillFiles(name, current.digest);
  return error !== null ? (
    <Note tone="bad" role="alert">
      {error.message}
    </Note>
  ) : data === undefined ? null : newer === undefined ? (
    <SkillBrowser files={data.current} />
  ) : (
    <SkillChanges before={data.current} after={newer.files} offer={offer} />
  );
}
