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

/** The same once files are marked as seen: those are folded, until the person opens one all the same. */
export function useFolding(
  folded: ReturnType<typeof useViewSet>,
  paths: ReadonlyArray<string>,
  isSeen: (path: string) => boolean,
) {
  const opened = useViewSet("seen/opened");
  const listOf = (path: string) => (isSeen(path) ? opened : folded);
  const has = (path: string) => listOf(path).has(path) !== isSeen(path);
  return {
    names: new Set(paths.filter(has)),
    has,
    toggle: (path: string) => {
      listOf(path).toggle(path);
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
