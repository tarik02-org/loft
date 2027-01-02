import type { ChangedFile } from "@loft/domain/Repository";
import { CodeAnchor } from "@loft/domain/codeAnchor";
import * as Plural from "@loft/utils/Plural";
import { isTestPath } from "@loft/utils/TestPath";
import * as Schema from "effect/Schema";
import { useMemo } from "react";

import { usePreference, useViewRef, useViewSet } from "./view.tsx";

const useLook = (name: string, initial: boolean) => {
  const [isOn, set] = usePreference(`changes/${name}`, Schema.Boolean, initial);
  return { isOn, set };
};

/** How a person likes to see changes, wherever those are from. */
export const useChangesLooks = () => ({
  /** Before and after beside each other. */
  split: useLook("split", false),
  wrap: useLook("wrap", true),
  tree: useLook("tree", true),
  /** Whether files of tests are shown. */
  tests: useLook("tests", true),
  /** Whether changes of spaces alone count. */
  spaces: useLook("spaces", true),
});

/** What is folded in changes, and where they are scrolled to. */
export const useChangesPlace = () => ({ folded: useViewSet("folded"), scroll: useViewRef("scroll", CodeAnchor) });

type Foldable = Pick<ChangedFile, "path" | "folds">;

const neverSeen = () => false;

/**
 * What is folded: also those files that are marked as seen, and those that nobody has to read, until the person opens one
 * all the same.
 */
export function useFolding(
  folded: ReturnType<typeof useViewSet>,
  files: ReadonlyArray<Foldable>,
  isSeen: (path: string) => boolean = neverSeen,
) {
  const opened = useViewSet("seen/opened");
  const folding = new Set(files.filter(({ folds }) => folds !== undefined).map(({ path }) => path));
  const isFoldedAtFirst = (path: string) => isSeen(path) || folding.has(path);
  const listOf = (path: string) => (isFoldedAtFirst(path) ? opened : folded);
  const has = (path: string) => listOf(path).has(path) !== isFoldedAtFirst(path);
  return {
    names: new Set(files.map(({ path }) => path).filter(has)),
    has,
    toggle: (path: string) => {
      listOf(path).toggle(path);
    },
    foldAll: () => {
      opened.set(new Set());
      folded.set(new Set(files.map(({ path }) => path)));
    },
    unfoldAll: () => {
      opened.set(new Set([...opened.names, ...folding]));
      folded.set(new Set());
    },
    /** Those that nobody has to read, as long as they are folded for that alone. */
    isUnread: (path: string) => folding.has(path) && !isSeen(path) && has(path),
    openUnread: () => {
      opened.set(new Set([...opened.names, ...folding]));
    },
    /** Lets go of what the person has done to one, as it is marked. */
    forget: (path: string) => {
      for (const list of [opened, folded]) {
        if (list.has(path)) {
          list.toggle(path);
        }
      }
    },
  };
}

interface TestFiles<File> {
  /** All that are not hidden. */
  readonly shown: ReadonlyArray<File> | undefined;
  readonly hidden: number;
  /** Shows one all the same, as somebody is led to it. */
  readonly show: (path: string) => void;
  readonly setAreShown: (areShown: boolean) => void;
}

/** Leaves out the files of tests, if a person does not want to see them. */
export function useTestFiles<File extends { readonly path: string }>(
  files: ReadonlyArray<File> | undefined,
): TestFiles<File> {
  const { tests } = useChangesLooks();
  const { names: wanted, has, toggle, set } = useViewSet("tests/wanted");
  const shown = useMemo(
    () => (tests.isOn ? files : files?.filter(({ path }) => wanted.has(path) || !isTestPath(path))),
    [files, tests.isOn, wanted],
  );
  return {
    shown,
    hidden: (files?.length ?? 0) - (shown?.length ?? 0),
    show: (path) => {
      if (!tests.isOn && isTestPath(path) && !has(path)) {
        toggle(path);
      }
    },
    setAreShown: (areShown) => {
      set(new Set());
      tests.set(areShown);
    },
  };
}

/** What is said of those that are hidden. */
export const testsHidden = (count: number): string => `${Plural.count(count, "test")} hidden`;
