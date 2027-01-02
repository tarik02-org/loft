import type { ChangedFile } from "@loft/domain/Repository";
import { Choice } from "@loft/ui/Choice";
import { Button } from "@loft/ui/button";
import { MenuCheckboxItem, MenuItem } from "@loft/ui/menu";
import { Toggle } from "@loft/ui/toggle";
import { cn } from "@loft/ui/utils";
import {
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  Columns2Icon,
  FlaskConicalOffIcon,
  PilcrowIcon,
  Rows3Icon,
  TextWrapIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { testsHidden, useChangesLooks, useFolding, useTestFiles } from "../client/changesView.ts";
import { useChangesView } from "./changesView.ts";

const LAYOUTS = [
  { id: "stacked", name: "Stacked", icon: Rows3Icon },
  { id: "split", name: "Split", icon: Columns2Icon },
] as const;

type Shown = Pick<ChangedFile, "path" | "folds">;

function useFoldingAll(files: ReadonlyArray<Shown>) {
  const { folded } = useChangesView();
  const { shown = [], hidden, setAreShown } = useTestFiles(files);
  const { names, foldAll, unfoldAll } = useFolding(folded, shown);
  const areAllFolded = shown.length > 0 && names.size === shown.length;
  return {
    hasFiles: shown.length > 0,
    hidden,
    setAreShown,
    label: areAllFolded ? "Expand all files" : "Collapse all files",
    Icon: areAllFolded ? ChevronsUpDownIcon : ChevronsDownUpIcon,
    toggle: areAllFolded ? unfoldAll : foldAll,
  };
}

interface ChangesLooksProps {
  /** All that are changed, also those that are hidden. */
  readonly files: ReadonlyArray<Shown>;
  /** Whether changes of spaces alone can be left out. */
  readonly canHideSpaces?: boolean;
  /** For the choice of one column or two, which is the widest. */
  readonly layoutClassName?: string;
}

/** How changes are drawn, as buttons of a bar: for who draws them in a `ChangesPane` of the same tab. */
export function ChangesLooks({ files, canHideSpaces = false, layoutClassName }: ChangesLooksProps) {
  const { split, wrap, tests, spaces } = useChangesLooks();
  const { hasFiles, hidden, setAreShown, label, Icon, toggle } = useFoldingAll(files);
  return (
    <>
      {hasFiles && (
        <Button size="icon-sm" variant="ghost" aria-label={label} title={label} onClick={toggle}>
          <Icon className="size-3.5" />
        </Button>
      )}
      <span className={cn("contents", layoutClassName)}>
        <Choice
          label="Layout"
          className="shrink-0"
          options={LAYOUTS}
          value={split.isOn ? "split" : "stacked"}
          onChange={(layout) => {
            split.set(layout === "split");
          }}
        />
      </span>
      <Look label="Wrap long lines" pressed={wrap.isOn} onToggle={wrap.set}>
        <TextWrapIcon className="size-3.5" />
      </Look>
      <Look
        label="Hide tests"
        title={hidden > 0 ? testsHidden(hidden) : "Hide tests"}
        pressed={!tests.isOn}
        onToggle={(areHidden) => {
          setAreShown(!areHidden);
        }}
      >
        <FlaskConicalOffIcon className="size-3.5" />
      </Look>
      {canHideSpaces && (
        <Look
          label="Hide changes of spaces"
          pressed={!spaces.isOn}
          onToggle={(isHidden) => {
            spaces.set(!isHidden);
          }}
        >
          <PilcrowIcon className="size-3.5" />
        </Look>
      )}
    </>
  );
}

/** The same as rows of a menu, where a bar has no room for them. */
export function ChangesLookRows({ files, canHideSpaces = false }: Omit<ChangesLooksProps, "layoutClassName">) {
  const { split, wrap, tests, spaces } = useChangesLooks();
  const { hasFiles, setAreShown, label, Icon, toggle } = useFoldingAll(files);
  return (
    <>
      <MenuCheckboxItem checked={split.isOn} closeOnClick={false} onCheckedChange={split.set}>
        Split view
      </MenuCheckboxItem>
      <MenuCheckboxItem checked={wrap.isOn} closeOnClick={false} onCheckedChange={wrap.set}>
        Wrap long lines
      </MenuCheckboxItem>
      <MenuCheckboxItem
        checked={!tests.isOn}
        closeOnClick={false}
        onCheckedChange={(areHidden) => {
          setAreShown(!areHidden);
        }}
      >
        Hide tests
      </MenuCheckboxItem>
      {canHideSpaces && (
        <MenuCheckboxItem
          checked={!spaces.isOn}
          closeOnClick={false}
          onCheckedChange={(isHidden) => {
            spaces.set(!isHidden);
          }}
        >
          Hide changes of spaces
        </MenuCheckboxItem>
      )}
      <MenuItem disabled={!hasFiles} onClick={toggle}>
        <Icon />
        {label}
      </MenuItem>
    </>
  );
}

interface LookProps {
  readonly label: string;
  /** What its tip says, if not that. */
  readonly title?: string;
  readonly pressed: boolean;
  readonly children: ReactNode;
  readonly onToggle: (isPressed: boolean) => void;
}

/** One of them that is on or off. */
export const Look = ({ label, title = label, pressed, children, onToggle }: LookProps) => (
  <Toggle aria-label={label} title={title} variant="ghost" size="sm" pressed={pressed} onPressedChange={onToggle}>
    {children}
  </Toggle>
);
