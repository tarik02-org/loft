import type * as Project from "@loft/domain/Project";
import { useRef, useState } from "react";

import { knownNow, useSettingsFor } from "@loft/client/queries/together";
import { Editor } from "#/components/editor/Editor.tsx";
import type { EditorHandle } from "#/components/editor/Editor.tsx";
import { suggested } from "@loft/client/message/mentionable";
import { SkillCalls } from "#/components/editor/SkillCalls.tsx";
import { documentOf } from "@loft/domain/documentOf";
import type { Written } from "@loft/client/equipment/equipment";
import { useZoneForNew } from "@loft/client/finding/shownZone";

interface PromptFieldProps {
  readonly name: string;
  readonly initial: string;
  readonly placeholder: string;
  /** The project that the automation is of; none before there is one. */
  readonly project: Project.Project | undefined;
}

/** What an automation sends: a message as any other, with the same signs, in a form. */
export function PromptField({ name, initial, placeholder, project }: PromptFieldProps) {
  const editor = useRef<EditorHandle>(null);
  const value = useRef<HTMLInputElement>(null);
  const [first] = useState(() => (initial === "" ? undefined : documentOf(initial)));
  const zoneId = useZoneForNew();
  const at: Written = project ?? { parentId: null, environmentIds: [], zoneId, equipment: [] };
  const settings = useSettingsFor(at);
  return (
    <SkillCalls at={at}>
      <div className="relative w-full rounded-lg border border-input bg-background shadow-xs/5 ring-ring/24 transition-shadow has-focus-visible:border-ring has-focus-visible:ring-[3px] dark:bg-input/32 [&_.message-editor]:min-h-20 [&_.message-editor]:px-3 [&_.message-editor]:py-1.5">
        <Editor
          ref={editor}
          isInForm
          zoneId={at.zoneId}
          projectId={project?.id}
          initial={first}
          placeholder={placeholder}
          onChange={() => {
            if (value.current !== null) {
              value.current.value = editor.current?.markdown() ?? "";
            }
          }}
          onSend={() => value.current?.form?.requestSubmit()}
          onBelow={() => false}
          onFiles={() => []}
          onSuggest={(sign, query) =>
            suggested(knownNow(), { equipment: at, project, terminals: [], settings }, sign, query)
          }
        />
        <input ref={value} type="hidden" name={name} defaultValue={initial} />
      </div>
    </SkillCalls>
  );
}
