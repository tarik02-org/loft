import { useMayAsk, useTagged } from "@loft/client/queries/requests";
import { LONGEST_TAG, Tag } from "@loft/domain/MayAsk";
import { Finder, PICKER_LIST, PICKER_ROWS, PickerField, PickerRow } from "@loft/ui/PickerField";
import { SearchLine, SearchList, SearchRows } from "@loft/ui/SearchList";
import * as SearchWords from "@loft/utils/SearchWords";
import { PlusIcon, TagIcon } from "lucide-react";
import { useState } from "react";

/** The row of a new one. No tag is only a space. */
const NEW = " ";

/** All that somebody has, or that something may be asked for by. */
function useTags(): { readonly tags: ReadonlyArray<Tag>; readonly isReady: boolean; readonly isFailed: boolean } {
  const { data: tagged, isPending, error } = useTagged();
  const { data: mayAsk = [] } = useMayAsk();
  const named = mayAsk.flatMap(({ whom }) => (whom._tag === "Tag" ? [whom.tag] : []));
  const tags = [...new Set([...(tagged ?? []).map(({ tag }) => tag), ...named])].toSorted((one, other) =>
    one.localeCompare(other),
  );
  return { tags, isReady: !isPending && error === null, isFailed: error !== null };
}

interface TagPickerProps {
  readonly label: string;
  /** What is said while none is chosen. */
  readonly none: string;
  readonly chosen: ReadonlyArray<Tag>;
  /** Whether it goes on after one, for another. */
  readonly several?: boolean;
  readonly isBusy?: boolean;
  /** Also for one that is chosen, to take it away. */
  readonly onPick: (tag: Tag) => void;
}

/** Tags there are, and new ones by their names. */
export function TagPicker({ label, none, chosen, several = false, isBusy = false, onPick }: TagPickerProps) {
  return (
    <PickerField
      label={label}
      shown={chosen.length === 0 ? none : chosen.join(", ")}
      isUsual={chosen.length === 0}
      isAsking={isBusy}
      isOpen
    >
      {(done) => (
        <TagList
          chosen={chosen}
          onPick={(tag) => {
            if (several) {
              onPick(tag);
            } else {
              done(() => {
                onPick(tag);
              });
            }
          }}
        />
      )}
    </PickerField>
  );
}

function TagList({ chosen, onPick }: Pick<TagPickerProps, "chosen" | "onPick">) {
  const { tags: all, isReady, isFailed } = useTags();
  const [query, setQuery] = useState("");
  const name = query.trim().slice(0, LONGEST_TAG).trim();
  const known = [...new Set([...all, ...chosen])];
  const found = known.filter((tag) => SearchWords.areIn(tag, SearchWords.of(query)));
  const isNew = isReady && name !== "" && !known.some((tag) => tag.toLowerCase() === name.toLowerCase());
  return (
    <div className={PICKER_LIST}>
      <SearchList items={[...found, ...(isNew ? [NEW] : [])]} words={query} onWords={setQuery}>
        <Finder label="Find a tag or name a new one" placeholder="Find a tag or name a new one" />
        <SearchRows aria-label="Tags" className={PICKER_ROWS}>
          {found.map((tag) => (
            <PickerRow
              key={tag}
              value={tag}
              icon={TagIcon}
              name={tag}
              isChosen={chosen.includes(tag)}
              onPress={() => {
                onPick(tag);
              }}
            />
          ))}
          {isNew && (
            <PickerRow
              value={NEW}
              icon={PlusIcon}
              name={`Create “${name}”`}
              onPress={() => {
                setQuery("");
                onPick(Tag.make(name));
              }}
            />
          )}
          {found.length === 0 && !isNew && (
            <SearchLine>{isFailed ? "Couldn’t load tags." : "No tags yet. Type a name."}</SearchLine>
          )}
        </SearchRows>
      </SearchList>
    </div>
  );
}
