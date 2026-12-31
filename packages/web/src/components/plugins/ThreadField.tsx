import { useProjects } from "@loft/client/queries/lists";
import { PICKER_LIST, PICKER_ROWS, PickerField } from "@loft/ui/PickerField";
import type { ThreadFieldProps } from "@loft/plugin/kit/ThreadField";

import { WhereList } from "#/components/projects/WhereList.tsx";

/** One thread, in a form of a plugin. One that is gone says so, or nobody would see why nothing comes there. */
export function ThreadField({ label, value, threads, first, onChange }: ThreadFieldProps) {
  const all = useProjects();
  return (
    <PickerField
      label={label}
      isLabeled={false}
      shown={threads.find(({ id }) => id === value)?.title ?? "Deleted thread"}
      isUsual={false}
      isAsking={false}
      isOpen
    >
      {(done) => (
        <div className={PICKER_LIST}>
          <WhereList
            value={{ kind: "thread", id: value }}
            threads={threads}
            projects={[]}
            all={all}
            first={first}
            headings={[["thread", first === undefined ? "Threads" : "Other threads"]]}
            label="Find a thread"
            className={PICKER_ROWS}
            onPick={(where) => {
              if (where.kind === "thread") {
                done(() => {
                  onChange(where.id);
                });
              }
            }}
          />
        </div>
      )}
    </PickerField>
  );
}
