import type { Project } from "@loft/domain/Project";
import { settingsParts } from "@loft/domain/SettingsPart";
import { byId, lineTo } from "@loft/domain/projectTree";
import { useProjects } from "@loft/plugin/client/known";
import { Things } from "@loft/ui/Things";

import { useApplyMemories, useMemories } from "../client/memory.ts";
import { MemoryDialog } from "./dialog.ts";
import { isOnProjectPage } from "./places.ts";

const { memory: PART } = settingsParts({ memory: { title: "Memory" } });

/** What is remembered in it, and in what it is inside of. */
export function ProjectMemories({ project }: { readonly project: Project }) {
  const projects = useProjects();
  const { data, error } = useMemories("");
  const memories = data ?? [];
  const apply = useApplyMemories();
  const line = lineTo(byId(projects), project.id);
  const seen = memories.flatMap((memory) => {
    const { scope } = memory;
    const at = scope._tag === "Project" ? line.find(({ id }) => id === scope.projectId) : undefined;
    return at === undefined || !isOnProjectPage(scope, projects) ? [] : [{ memory, at }];
  });
  return (
    <Things
      {...PART}
      empty={data === undefined ? null : "No memories yet."}
      things={seen.toSorted((one, other) => line.indexOf(other.at) - line.indexOf(one.at))}
      error={error ?? apply.error}
      keyOf={({ memory }) => memory.id}
      nameOf={({ memory }) => memory.name}
      detail={({ memory }) => memory.description}
      from={({ at }) => (at.id === project.id ? undefined : { kind: "project", id: at.id, name: at.name })}
      warning={() => "Agents will no longer know this. You can undo it in the history on the page Memory."}
      opens={() => "look"}
      dialog={(one, onClose) => (
        <MemoryDialog
          {...(one === undefined
            ? { scope: { _tag: "Project", zoneId: project.zoneId, projectId: project.id } }
            : { memoryId: one.memory.id })}
          onClose={onClose}
        />
      )}
      onRemove={({ memory: { id, version, name } }) =>
        apply.run({ message: `Delete ${name}`, changes: [{ _tag: "Delete", id, version }] })
      }
    />
  );
}
