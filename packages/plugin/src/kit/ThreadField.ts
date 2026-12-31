import type { Thread, ThreadId } from "@loft/domain/Thread";

import { fromApp } from "../host/appParts.ts";

export interface ThreadFieldProps {
  /** For who does not see what it belongs to. */
  readonly label: string;
  readonly value: ThreadId;
  /** Those that can be chosen, of `useThreads`. */
  readonly threads: ReadonlyArray<Thread>;
  /** Those of them that are most likely meant. They stand before all others, under these words. */
  readonly first?: { readonly heading: string; readonly ids: ReadonlySet<ThreadId> } | undefined;
  readonly onChange: (id: ThreadId) => void;
}

/** One thread, found by what it is called, with the project that it is in. */
export const ThreadField = fromApp("ThreadField");
