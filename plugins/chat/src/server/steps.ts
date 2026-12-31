import type { Live } from "@loft/domain/Thread";

const READS = "reading";
const CHANGES = "changing files";
const WITH_OTHERS = "working with other agents";
const OTHER = "using a tool";

/** Of Loft's own tools, those that say more than that one is used. */
const STEPS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    bash: "running a command",
    codemode: "running a script",
    read: READS,
    look: READS,
    read_mention: READS,
    read_thread: READS,
    search_threads: READS,
    write: CHANGES,
    edit: CHANGES,
    copy: CHANGES,
    delegate: WITH_OTHERS,
    start_thread: WITH_OTHERS,
    tell_thread: WITH_OTHERS,
    wait_for_threads: WITH_OTHERS,
  }),
);

/** What the agent does now, in few words that tell nobody more than that; nothing while it thinks or writes. */
export function stepOf({ tools }: Pick<Live, "tools">): string | undefined {
  const name = tools.findLast(({ isLeft }) => isLeft !== true)?.name;
  return name === undefined ? undefined : (STEPS.get(name) ?? OTHER);
}
