import type { Loaded } from "@loft/domain/changes";
import { sidesOf, textInPatch } from "@loft/domain/wholeFile";
import { hydratePartialDiff } from "@pierre/diffs";
import type { FileDiffLoadedChangedFiles, FileDiffMetadata } from "@pierre/diffs";
import * as PosixPath from "@loft/utils/PosixPath";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useRef, useState } from "react";

import { showFailure } from "#/base/toasts.tsx";

/**
 * Reads all of a file as it is with these changes, and before them if whoever reads it can say that too. It fails with why
 * that can't be shown.
 */
export type ReadWhole = (path: string) => Effect.Effect<{ readonly now: string; readonly before?: string }, Reason>;

class AnotherFile extends Schema.TaggedError<AnotherFile>()("AnotherFile", {}) {
  override get message(): string {
    return "It has changed since these changes were read.";
  }
}

interface Own extends Loaded {
  /** How far it is with one that is read without a press. */
  readonly asked?: "coming" | "failed";
}
type AllLoaded = ReadonlyMap<string, Loaded>;
interface Kept {
  readonly shown: ReadonlyMap<string, Own>;
  /** Whole ones that are folded now, whose changes nobody reads meanwhile. */
  readonly folded: ReadonlyMap<string, Own>;
}

/** All of one that was added or deleted is among its changes. */
const leavesOut = ({ isPartial, type, hunks }: FileDiffMetadata): boolean =>
  isPartial && hunks.length > 0 && (type === "change" || type === "rename-changed");

/** The view makes a diff whole in its place. Each view does that to one of its own, and keeps it while nothing is new. */
export function ownOf(before: Kept, loaded: AllLoaded, canRead: boolean): Kept {
  const { shown, folded } = before;
  const next = new Map(
    [...loaded].map(([path, one]) => {
      const known = shown.get(path) ?? folded.get(path);
      const canBeWhole = canRead && leavesOut(one.diff);
      if (known === undefined || known.source !== one.source) {
        return [path, { ...one, diff: { ...one.diff }, canBeWhole }] as const;
      }
      return [path, known.canBeWhole === canBeWhole ? known : { ...known, canBeWhole }] as const;
    }),
  );
  if (next.size === shown.size && [...next].every(([path, one]) => shown.get(path) === one)) {
    return before;
  }
  const away = [...folded, ...shown].filter(([path, { diff }]) => !loaded.has(path) && !diff.isPartial);
  return { shown: next, folded: new Map(away) };
}

const contentsOf = (read: ReadWhole, path: string, diff: FileDiffMetadata) =>
  Effect.flatMap(read(path), ({ now, before }): Effect.Effect<FileDiffLoadedChangedFiles, AnotherFile> => {
    const sides = sidesOf(diff, textInPatch(now), before);
    return sides === undefined
      ? Effect.fail(new AnotherFile())
      : Effect.succeed({
          oldFile: { name: diff.prevName ?? diff.name, contents: sides.before },
          newFile: { name: diff.name, contents: sides.now },
        });
  });

/** Files whose unchanged lines can be shown, for a `ChangesView`. */
export interface WholeFiles {
  /** For the view, once somebody wants to see more of a file. Why it failed is said here. */
  readonly load: (diff: FileDiffMetadata) => Promise<FileDiffLoadedChangedFiles>;
  /** One is whole now, as the view says each time that it draws it. */
  readonly onWhole: (path: string, diff: FileDiffMetadata) => void;
}

const NOTHING: Kept = { shown: new Map(), folded: new Map() };

/** The changes as one view has them, which become whole files where somebody wants to see more. */
export function useWholeFiles(loaded: AllLoaded, read: ReadWhole | undefined) {
  const [before, setKept] = useState(NOTHING);
  const kept = ownOf(before, loaded, read !== undefined);
  if (kept !== before) {
    setKept(kept);
  }
  const { shown: own } = kept;
  const putAway = useRef<() => void>(undefined);
  const heard = useRef(new WeakSet<FileDiffMetadata>());
  /** Several may want the same at once. */
  const coming = useRef(new WeakMap<FileDiffMetadata, ReturnType<typeof contentsOf>>());
  const replace = (path: string, to: (one: Own) => Own) => {
    setKept((all) => {
      const one = all.shown.get(path);
      return one === undefined ? all : { ...all, shown: new Map([...all.shown, [path, to(one)]]) };
    });
  };
  const contents = (by: ReadWhole, path: string, diff: FileDiffMetadata) => {
    const known = coming.current.get(diff);
    if (known !== undefined) {
      return known;
    }
    const once = Effect.runSync(Effect.cached(contentsOf(by, path, diff))).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          coming.current.delete(diff);
        }),
      ),
    );
    coming.current.set(diff, once);
    return once;
  };
  const whole: WholeFiles | undefined =
    read === undefined
      ? undefined
      : {
          load: (diff) => {
            const path = [...own].find(([, one]) => one.diff === diff)?.[0] ?? diff.name;
            putAway.current?.();
            return contents(read, path, diff).pipe(
              Effect.tapError((error) =>
                Effect.sync(() => {
                  putAway.current = showFailure(`Couldn't show more of ${PosixPath.name(path)}`, error);
                }),
              ),
              Effect.runPromise,
            );
          },
          onWhole: (path, diff) => {
            if (!heard.current.has(diff)) {
              heard.current.add(diff);
              replace(path, (one) => ({ ...one }));
            }
          },
        };
  /** Whether a file is not whole yet, and nothing has kept it from being read without a press. */
  const mayCome = (path: string): boolean => {
    const one = own.get(path);
    return one?.canBeWhole === true && one.diff.isPartial && one.asked !== "failed";
  };
  /**
   * Has a file be whole without a press, as something is at a line that its changes leave out. Answers whether that may
   * still come. It is tried once for the same changes, and a failure is not told.
   */
  const ask = (path: string): boolean => {
    const one = own.get(path);
    if (read === undefined || one === undefined || !mayCome(path)) {
      return false;
    }
    if (one.asked === undefined) {
      replace(path, (now) => (now.diff === one.diff ? { ...now, asked: "coming" } : now));
      contents(read, path, one.diff).pipe(
        Effect.match({
          onSuccess: (files) => {
            replace(path, (now) =>
              now.diff === one.diff && now.diff.isPartial
                ? { ...now, diff: hydratePartialDiff("clone", now.diff, files) }
                : now,
            );
          },
          onFailure: () => {
            replace(path, (now) => (now.diff === one.diff ? { ...now, asked: "failed" } : now));
          },
        }),
        Effect.runFork,
      );
    }
    return true;
  };
  const shown: AllLoaded = own;
  return { loaded: shown, whole, ask, mayCome };
}
