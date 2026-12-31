import type { Environment } from "@loft/domain/Environment";
import type { EnvironmentPlace } from "@loft/plugin/web/Entries";
import { LoginCommand } from "@loft/plugin/kit/LoginCommand";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, OneOf, text } from "@loft/ui/fields";
import { Command } from "@loft/ui/parts";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { EDITORS, hostOf } from "../client/editors.ts";
import type { EditorId, Way } from "../client/editors.ts";
import { keepWay, keptNow } from "./kept.ts";
import { openAt } from "./openAt.ts";

type WayId = "loft" | Way["_tag"];
const WAYS: ReadonlyArray<{ readonly id: WayId; readonly name: string }> = [
  { id: "loft", name: "loft ssh" },
  { id: "Named", name: "Another name" },
  { id: "Here", name: "It's this computer" },
];

/** Until a person says it, one's own computer is likely the one that they sit at. */
const firstWay = ({ id, target }: Environment): WayId => {
  const { editor, ways } = keptNow();
  return ways[id]?._tag ?? (editor === null && target._tag === "Computer" ? "Here" : "loft");
};

export interface OpenInDialogProps {
  readonly place: EnvironmentPlace;
  /** From the settings, where nothing is opened. */
  readonly isOnlyKept?: boolean;
  readonly onClose: () => void;
}

/** Which editor, and how this computer reaches the environment. */
export function OpenInDialog({ place, isOnlyKept = false, onClose }: OpenInDialogProps) {
  const { environment } = place;
  const kept = keptNow();
  const before = kept.ways[environment.id];
  const [editor, setEditor] = useState<EditorId>(kept.editor ?? "vscode");
  const [wayId, setWayId] = useState<WayId>(() => firstWay(environment));
  return (
    <FormDialog
      title={`Open ${environment.name} in an editor`}
      description="Only for this device."
      action={isOnlyKept ? "Save" : "Open"}
      onClose={onClose}
      onSubmit={(form) => {
        const way: Way | undefined =
          wayId === "loft"
            ? undefined
            : wayId === "Here"
              ? { _tag: "Here" }
              : { _tag: "Named", host: text(form, "host") };
        keepWay(editor, environment.id, way);
        if (!isOnlyKept) {
          openAt(place, editor, way);
        }
        return Effect.void;
      }}
    >
      <OneOf label="Editor" options={EDITORS} value={editor} onChange={setEditor} />
      <OneOf label={`This computer reaches ${environment.name} by`} options={WAYS} value={wayId} onChange={setWayId} />
      {wayId === "Named" && (
        <Field
          label="Name"
          hint="The name ssh uses on this computer, such as one from ~/.ssh/config."
          name="host"
          required
          pattern="[^\s\/?#%]+"
          defaultValue={before?._tag === "Named" ? before.host : ""}
        />
      )}
      {wayId === "loft" && (
        <FieldGroup
          label="Run once in a terminal on this computer"
          hint={`The first command signs in. The second lets editors find ${hostOf(environment.name)} and your other environments.`}
        >
          <div className="grid gap-1.5">
            <LoginCommand />
            <Command text="~/.loft/bin/loft ssh setup" label="Copy the command that sets up ssh" />
          </div>
        </FieldGroup>
      )}
    </FormDialog>
  );
}
