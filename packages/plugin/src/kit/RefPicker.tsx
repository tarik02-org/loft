import type { RepositoryRefs } from "@loft/domain/Skill";
import { Finder, Named, PICKER_LIST, PICKER_ROWS, PickerField, PickerRow } from "@loft/ui/PickerField";
import { SearchGroup, SearchGroupLabel, SearchLine, SearchList, SearchRows } from "@loft/ui/SearchList";
import { GitBranchIcon, TagIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";

import { refsFound } from "./refs.ts";

const MAIN = "Default branch";
const GROUP = "px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground";

interface RefPickerProps {
  readonly label: string;
  readonly isLabeled?: boolean;
  /** Nothing while it is not known what there is: then a name can be written. */
  readonly refs: RepositoryRefs | undefined;
  readonly isAsking: boolean;
  /** Whether there is a repository to choose one of. */
  readonly isOpen: boolean;
  /** `null` for the main one, where nobody knows how that is called. */
  readonly chosen: string | null;
  readonly onChoose: (name: string | null) => void;
}

/** Chooses a branch of a repository, or a tag if it has any. */
export const RefPicker = ({ label, isLabeled = true, refs, isAsking, isOpen, chosen, onChoose }: RefPickerProps) => (
  <PickerField
    label={label}
    isLabeled={isLabeled}
    shown={chosen ?? MAIN}
    isUsual={chosen === null}
    isAsking={isAsking}
    isOpen={isOpen}
  >
    {(done) =>
      refs === undefined ? (
        <Named
          label={label}
          placeholder="A name"
          icon={GitBranchIcon}
          usual={MAIN}
          isAsking={isAsking}
          onChoose={(named) => done(() => onChoose(named === "" ? null : named))}
        />
      ) : (
        <RefList refs={refs} chosen={chosen} onChoose={(name) => done(() => onChoose(name))} />
      )
    }
  </PickerField>
);

interface RefListProps {
  readonly refs: RepositoryRefs;
  readonly chosen: string | null;
  readonly onChoose: (name: string) => void;
}

function RefList({ refs, chosen, onChoose }: RefListProps) {
  const [words, setWords] = useState("");
  const { branches, tags, more } = refsFound(refs, words);
  const search = refs.tags.length === 0 ? "Search branches" : "Search branches and tags";
  const rows = (names: ReadonlyArray<string>, icon: LucideIcon) =>
    names.map((name) => (
      <PickerRow
        key={name}
        value={name}
        icon={icon}
        name={name}
        isChosen={name === chosen}
        onPress={() => {
          onChoose(name);
        }}
      />
    ));
  return (
    <div className={PICKER_LIST}>
      <SearchList items={[...branches, ...tags]} words={words} onWords={setWords}>
        <Finder label={search} placeholder={search} />
        <SearchRows aria-label="Branches and tags" className={PICKER_ROWS}>
          {branches.length > 0 && (
            <SearchGroup>
              <SearchGroupLabel className={GROUP}>Branches</SearchGroupLabel>
              {rows(branches, GitBranchIcon)}
            </SearchGroup>
          )}
          {tags.length > 0 && (
            <SearchGroup>
              <SearchGroupLabel className={GROUP}>Tags</SearchGroupLabel>
              {rows(tags, TagIcon)}
            </SearchGroup>
          )}
          {branches.length + tags.length === 0 && <SearchLine>No results</SearchLine>}
          {more > 0 && <SearchLine>{more} more, found by their names</SearchLine>}
        </SearchRows>
      </SearchList>
    </div>
  );
}
