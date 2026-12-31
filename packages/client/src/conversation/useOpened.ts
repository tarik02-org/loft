import type { useViewSet } from "@loft/plugin/client/view";
import { useState } from "react";

/**
 * What is open in a thread: what a person has opened, and for as long as somebody is led to something, which `key` is
 * of, also what hides that. A person may fold the latter too, until they are led elsewhere.
 */
export function useOpened(kept: ReturnType<typeof useViewSet>, lentFor: ReadonlySet<string>, key: unknown) {
  /** What a person folded that is open for that only. */
  const [folded, setFolded] = useState<{ readonly key: unknown; readonly names: ReadonlySet<string> }>();
  const isFolded = (name: string) => folded !== undefined && folded.key === key && folded.names.has(name);
  const lent = [...lentFor].filter((name) => !isFolded(name));
  const names = new Set([...kept.names, ...lent]);
  return {
    names,
    has: (name: string) => names.has(name),
    toggle: (name: string) => {
      const isLent = lent.includes(name);
      if (isLent) {
        setFolded({ key, names: new Set([...lentFor].filter((one) => one === name || isFolded(one))) });
      }
      if (kept.has(name) || !isLent) {
        kept.toggle(name);
      }
    },
    /** What is in sight stays as it is, so what was opened for it does too. */
    keepAll: () => {
      kept.set((before) => new Set([...before, ...names]));
    },
  };
}
