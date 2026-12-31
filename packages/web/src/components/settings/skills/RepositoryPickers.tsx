import type { RepositoryFolders } from "@loft/domain/Skill";
import { RefPicker } from "@loft/plugin/kit/RefPicker";
import { Finder, Named, PICKER_LIST, PICKER_ROWS, PickerField, PickerRow } from "@loft/ui/PickerField";
import { SearchLine, SearchList, SearchRows } from "@loft/ui/SearchList";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";
import { FolderIcon } from "lucide-react";
import { useState } from "react";
import type { KeyboardEvent } from "react";

import { Crumbs } from "#/components/folders/browserParts.tsx";
import { foldersFound } from "#/components/settings/skills/repositoryChoice.ts";
import type { RepositoryChoice } from "#/components/settings/skills/useRepositoryChoice.ts";

const ALL = "Whole repository";
/** The row for where one is, which no path is called. */
const HERE = "/";

/** The branch and the folder of a repository, side by side. */
export const RepositoryPickers = ({
  repository: { name, isOpen, refs, folders, isAskingRefs, isAskingFolders, ref, setRef, folder, setFolder },
}: {
  readonly repository: RepositoryChoice;
}) => (
  <div className="grid grid-cols-2 gap-3">
    <RefPicker
      label="Branch or tag"
      refs={refs}
      isAsking={isAskingRefs}
      isOpen={isOpen}
      chosen={ref}
      onChoose={setRef}
    />
    <PickerField
      label="Folder"
      shown={folder === "" ? ALL : folder}
      isUsual={folder === ""}
      isAsking={isAskingFolders}
      isOpen={isOpen}
      align="end"
    >
      {(done) =>
        folders === undefined ? (
          <Named
            label="Folder"
            placeholder="A path"
            icon={FolderIcon}
            usual={ALL}
            isAsking={isAskingRefs || isAskingFolders}
            onChoose={(path) => done(() => setFolder(path.replace(/^\/+|\/+$/g, "")))}
          />
        ) : (
          <FolderList name={name} all={folders} chosen={folder} onChoose={(path) => done(() => setFolder(path))} />
        )
      }
    </PickerField>
  </div>
);

const above = (path: string): string | undefined => (path === "" ? undefined : PosixPath.parent(`/${path}`).slice(1));

const skillsIn = (count: number) => (count === 0 ? undefined : Plural.count(count, "skill"));

interface FolderListProps {
  /** What the repository is called. */
  readonly name: string;
  readonly all: RepositoryFolders;
  readonly chosen: string;
  readonly onChoose: (path: string) => void;
}

/** The folders of a repository, walked through: the first row takes the one that is open, and one with others in it opens. */
function FolderList({ name, all: { folders }, chosen, onChoose }: FolderListProps) {
  const [at, setAt] = useState(above(chosen) ?? "");
  const [words, setWords] = useState("");
  const [highlighted, setHighlighted] = useState<string>();
  const { rows, more } = foldersFound(folders, at, words);
  const isSought = words.trim() !== "";
  const go = (path: string) => {
    setAt(path);
    setWords("");
  };
  const up = above(at);
  const parts = at === "" ? [] : at.split("/");
  const here = folders.find(({ path }) => path === at);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement> & { readonly preventBaseUIHandler?: () => void }) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // It would send the form, and go into the folder.
      event.preventDefault();
      event.stopPropagation();
      event.preventBaseUIHandler?.();
      const row = rows.find(({ path }) => path === highlighted);
      if (row !== undefined || !isSought) {
        onChoose(row?.path ?? at);
      }
    } else if (event.key === "Backspace" && words === "" && !event.repeat && up !== undefined) {
      event.preventDefault();
      go(up);
    }
  };
  return (
    <div className={PICKER_LIST}>
      <Crumbs
        crumbs={[
          { name, path: "" },
          ...parts.map((part, index) => ({ name: part, path: parts.slice(0, index + 1).join("/") })),
        ]}
        above={up}
        onGo={go}
      />
      <SearchList
        // Elsewhere it begins with the first row again.
        key={at}
        items={[...(isSought ? [] : [HERE]), ...rows.map(({ path }) => path)]}
        words={words}
        onWords={setWords}
        onHighlighted={setHighlighted}
      >
        <Finder label="Search folders" placeholder="Search folders" onKeyDown={onKeyDown} />
        <SearchRows aria-label="Folders" className={PICKER_ROWS}>
          {!isSought && (
            <PickerRow
              value={HERE}
              icon={FolderIcon}
              name={at === "" ? ALL : `All of ${PosixPath.name(at)}`}
              detail={skillsIn(here?.skills ?? 0)}
              isChosen={at === chosen}
              onPress={() => {
                onChoose(at);
              }}
            />
          )}
          {rows.map(({ path, name: called, skills, goesOn }) => (
            <PickerRow
              key={path}
              value={path}
              icon={FolderIcon}
              name={called}
              detail={skillsIn(skills)}
              isChosen={path === chosen}
              goesOn={goesOn}
              onPress={() => {
                if (goesOn) {
                  go(path);
                } else {
                  onChoose(path);
                }
              }}
            />
          ))}
          {isSought && rows.length === 0 && <SearchLine>No results</SearchLine>}
          {more > 0 && <SearchLine>{more} more. Search to find them</SearchLine>}
        </SearchRows>
      </SearchList>
    </div>
  );
}
