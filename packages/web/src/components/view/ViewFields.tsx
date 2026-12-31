import {
  APART,
  GROUPS,
  KINDS,
  lookOf,
  LOOKS,
  sayingLook,
  viewOf,
  WITH_CONTENT,
  withValue,
} from "@loft/domain/ThreadView";
import type { Apart, Content, Group, Look, SaidView, ThreadView, ViewKey, WithContent } from "@loft/domain/ThreadView";
import { Choice } from "@loft/ui/Choice";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Switch } from "@loft/ui/switch";
import { cn } from "@loft/ui/utils";
import {
  ActivityIcon,
  BellIcon,
  ChevronDownIcon,
  ClockIcon,
  CoinsIcon,
  EyeIcon,
  EyeOffIcon,
  FileIcon,
  FoldVerticalIcon,
  LayersIcon,
  PinIcon,
} from "lucide-react";
import { createContext, useContext, useId, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { GROUP_WORDS, KIND_WORDS, LOOK_WORDS } from "#/components/view/words.ts";
import type { LineIcon } from "#/components/view/words.ts";

export interface ViewFieldsProps {
  readonly says: SaidView;
  readonly onSay: (says: SaidView) => void;
  /** Hears what somebody points at. */
  readonly onPoint?: ((key: ViewKey | undefined) => void) | undefined;
}
interface Fields extends ViewFieldsProps {
  readonly view: ThreadView;
}
const FieldsContext = createContext<Fields | undefined>(undefined);
const useFields = (): Fields => {
  const fields = useContext(FieldsContext);
  if (fields === undefined) {
    throw new Error("Only within the fields of a view");
  }
  return fields;
};

function useValue<Key extends ViewKey>(key: Key) {
  const { says, view, onSay } = useFields();
  const change = (value: ThreadView[Key]) => {
    onSay(withValue(says, key, value));
  };
  return [view[key], change] as const;
}

const usePointing = (key: ViewKey) => {
  const { onPoint } = useFields();
  return onPoint === undefined
    ? {}
    : {
        onPointerEnter: ({ pointerType }: { readonly pointerType: string }) => {
          if (pointerType === "mouse") {
            onPoint(key);
          }
        },
        onPointerLeave: () => {
          onPoint(undefined);
        },
      };
};

const LINE =
  "flex min-h-7 items-center gap-2 rounded-md px-2 text-[0.8125rem] text-foreground/85 hover:bg-accent max-md:min-h-11 max-md:gap-3 max-md:px-3 max-md:text-base";
const ICON = "size-3.5 shrink-0 text-muted-foreground max-md:size-5";
/** Below a name, or beside one that is within another. */
const QUIET =
  "flex h-5 cursor-pointer items-center gap-0.5 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:text-foreground disabled:cursor-default disabled:text-muted-foreground/50 max-md:h-7 max-md:text-sm";

type OnOff = { [Key in ViewKey]: ThreadView[Key] extends boolean ? Key : never }[ViewKey];

interface LineProps {
  readonly of: OnOff;
  readonly name: string;
  readonly icon: LineIcon;
  readonly after?: ReactNode;
  /** More of it, below its name. */
  readonly children?: ReactNode;
}

function Line({ of, name, icon: Icon, after, children }: LineProps) {
  const id = useId();
  const [isOn, change] = useValue(of);
  return (
    <div className={LINE} {...usePointing(of)}>
      <Icon className={ICON} />
      <div className="min-w-0 flex-1 py-1">
        <div className="flex items-center gap-0.5">
          <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer truncate has-[+button]:flex-none">
            {name}
          </label>
          {after}
        </div>
        {children}
      </div>
      <Switch id={id} size="sm" checked={isOn} onCheckedChange={change} />
    </div>
  );
}

const CONTENT: Readonly<Record<Content, readonly [name: string, icon: LineIcon]>> = {
  never: ["Never", EyeOffIcon],
  active: ["While active", ActivityIcon],
  turn: ["During the turn", ClockIcon],
  always: ["Always", EyeIcon],
};
/** What is said on the way is all of its row, so it is there or not. */
const CHOICES = {
  words: { label: "Show", names: ["active", "turn", "always"] },
  others: { label: "Expand content", names: ["never", "active", "turn", "always"] },
} as const;

/** It is there also while none of them is in sight, and can't be used then: or all below would go up and down. */
function ContentOf({ group, isUsed }: { readonly group: WithContent; readonly isUsed: boolean }) {
  const [value, change] = useValue(`content.${group}`);
  const { label, names } = CHOICES[group === "words" ? "words" : "others"];
  const says = CONTENT[value][0].toLowerCase();
  return (
    <MenuButton
      align="start"
      entries={names.map((name) => ({
        label: CONTENT[name][0],
        icon: CONTENT[name][1],
        isChecked: name === value,
        onSelect: () => {
          change(name);
        },
      }))}
      render={
        <button
          type="button"
          disabled={!isUsed}
          aria-label={`${label} of ${GROUP_WORDS[group].name.toLowerCase()}: ${says}`}
          className={QUIET}
        />
      }
    >
      {label}: {says}
      <ChevronDownIcon className="size-3" />
    </MenuButton>
  );
}

const SIGHTS = [
  ["group", "With the rest", LayersIcon],
  ["shown", "Always in sight", PinIcon],
  ["folded", "Always folded", EyeOffIcon],
] as const;

function KindLine({ kind }: { readonly kind: Apart }) {
  const [value, change] = useValue(`only.${kind}`);
  const says = SIGHTS.find(([sight]) => sight === value)?.[1];
  return (
    <div className={cn(LINE, "ps-7.5 max-md:ps-10")} {...usePointing(`only.${kind}`)}>
      <span className="min-w-0 flex-1 truncate">{KIND_WORDS[kind][0]}</span>
      <MenuButton
        entries={SIGHTS.map(([sight, label, icon]) => ({
          label,
          icon,
          isChecked: sight === value,
          onSelect: () => {
            change(sight);
          },
        }))}
        render={
          <button
            type="button"
            aria-label={`${KIND_WORDS[kind][0]}: ${says}`}
            className={cn(QUIET, "shrink-0", value !== "group" && "font-medium text-foreground")}
          />
        }
      >
        {says}
        <ChevronDownIcon className="size-3" />
      </MenuButton>
    </div>
  );
}

const hasContent = (group: Group): group is WithContent => WITH_CONTENT.some((one) => one === group);

function GroupLines({ group }: { readonly group: Group }) {
  const { view } = useFields();
  const [isOpen, setIsOpen] = useState(false);
  const listId = useId();
  const kinds = APART.filter((kind) => KINDS[kind] === group);
  const { name, icon } = GROUP_WORDS[group];
  const said = kinds.filter((kind) => view[`only.${kind}`] !== "group").length;
  const isUsed = view[`shows.${group}`] || kinds.some((kind) => view[`only.${kind}`] === "shown");
  return (
    <>
      <Line
        of={`shows.${group}`}
        name={name}
        icon={icon}
        after={
          kinds.length > 0 && (
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={listId}
              aria-label={`Kinds of ${name.toLowerCase()}`}
              className="flex h-5 min-w-5 shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-sm px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:h-7 max-md:min-w-9"
              onClick={() => {
                setIsOpen(!isOpen);
              }}
            >
              {said > 0 && <span className="text-xs font-medium text-primary tabular-nums">{said}</span>}
              <FoldChevron isOpen={isOpen} className="size-3 max-md:size-4" />
            </button>
          )
        }
      >
        {hasContent(group) ? <ContentOf group={group} isUsed={isUsed} /> : undefined}
      </Line>
      {kinds.length > 0 && (
        <Fold open={isOpen}>
          <div id={listId} className="pb-1.5">
            {kinds.map((kind) => (
              <KindLine key={kind} kind={kind} />
            ))}
          </div>
        </Fold>
      )}
    </>
  );
}

const WORK_LINES = [
  { id: "above", name: "Above" },
  { id: "below", name: "Below" },
  { id: "hidden", name: "Hidden" },
] as const;

interface ChoiceLineProps<Id extends string> extends Pick<
  ComponentProps<typeof Choice<Id>>,
  "options" | "value" | "onChange"
> {
  readonly name: string;
  readonly icon: LineIcon;
}

/** A line whose choices are all in sight, below its name. */
export const ChoiceLine = <Id extends string>({ name, icon: Icon, ...choice }: ChoiceLineProps<Id>) => (
  <>
    <div className={cn(LINE, "hover:bg-transparent")}>
      <Icon className={ICON} />
      <span className="min-w-0 flex-1 truncate">{name}</span>
    </div>
    <Choice label={name} size="sm" className="ms-7.5 me-2 mb-1.5 w-auto *:flex-auto max-md:ms-10" {...choice} />
  </>
);

function LineOfTurn() {
  const [value, change] = useValue("line");
  return (
    <div {...usePointing("line")}>
      <ChoiceLine name="Time worked" icon={ClockIcon} options={WORK_LINES} value={value} onChange={change} />
    </div>
  );
}

const bar = (x: number, y: number, width: number, opacity: number, height = 3) => (
  <rect key={`${x} ${y}`} x={x} y={y} width={width} height={height} rx={height / 2} opacity={opacity} />
);
const PICTURES: Readonly<Record<Look, ReactNode>> = {
  calm: [bar(8, 24, 66, 0.55), bar(8, 31, 58, 0.55), bar(8, 38, 40, 0.55)],
  normal: [
    bar(8, 21, 3, 0.35),
    bar(14, 21, 42, 0.25),
    bar(8, 29, 66, 0.55),
    bar(8, 35, 58, 0.55),
    bar(8, 41, 40, 0.55),
    bar(8, 48, 18, 0.25, 2),
  ],
  full: [
    ...[42, 50, 34].flatMap((width, index) => [bar(8, 20 + index * 6, 3, 0.35), bar(14, 20 + index * 6, width, 0.25)]),
    bar(8, 42, 66, 0.55),
    bar(8, 48, 46, 0.55),
  ],
};
// SAFETY: it has these keys.
const ALL_LOOKS = Object.keys(LOOKS) as ReadonlyArray<Look>;

function Looks() {
  const { says, view, onSay } = useFields();
  const exact = lookOf(view);
  const { look: near = "normal" } = says;
  return (
    <div role="group" aria-label="Look" className="grid grid-cols-3 gap-2 px-2 pt-1 pb-3">
      {ALL_LOOKS.map((look) => (
        <button
          key={look}
          type="button"
          aria-pressed={look === exact}
          className="group/look cursor-pointer text-center text-xs text-muted-foreground outline-none hover:text-foreground aria-pressed:font-medium aria-pressed:text-foreground max-md:text-sm"
          onClick={() => {
            onSay(sayingLook(look));
          }}
        >
          <svg
            viewBox="0 0 84 56"
            aria-hidden
            className={cn(
              "mx-auto mb-1 block w-full max-w-32 rounded-md border bg-background fill-foreground transition-[box-shadow,border-color] group-hover/look:border-foreground/40 group-focus-visible/look:ring-2 group-focus-visible/look:ring-ring",
              look === near && "border-primary",
              look === exact && "ring-1 ring-primary",
            )}
          >
            {bar(48, 6, 28, 0.16, 9)}
            {PICTURES[look]}
          </svg>
          {LOOK_WORDS[look]}
        </button>
      ))}
    </div>
  );
}

/** Fields that belong together, under what they are about. */
export const FieldsOf = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <div className="border-t py-1">
    <h3 className="px-2 pt-1 pb-0.5 text-xs font-medium text-muted-foreground max-md:text-sm">{title}</h3>
    {children}
  </div>
);

/** What of an agent's work threads show. */
export function ViewFields(props: ViewFieldsProps) {
  return (
    <FieldsContext value={{ ...props, view: viewOf(props.says) }}>
      <Looks />
      <FieldsOf title="In sight">
        {GROUPS.map((group) => (
          <GroupLines key={group} group={group} />
        ))}
        <Line of="hasEvents" name="Events with nothing new" icon={BellIcon} />
      </FieldsOf>
      <FieldsOf title="Turn">
        <Line of="isTogether" name="Steps in a row as one line" icon={LayersIcon} />
        <Line of="folds" name="Fold the work once done" icon={FoldVerticalIcon} />
        <Line of="hasFiles" name="List of edited files" icon={FileIcon} />
        <Line of="hasPrice" name="Price" icon={CoinsIcon} />
        <LineOfTurn />
      </FieldsOf>
    </FieldsContext>
  );
}
