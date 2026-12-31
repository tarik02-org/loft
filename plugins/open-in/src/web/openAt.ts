import type { EnvironmentPlace } from "@loft/plugin/web/Entries";

import { addressIn, editorOf } from "../client/editors.ts";
import type { EditorId, Way } from "../client/editors.ts";

/** Goes on in the editor. The browser asks whether it may, and stays on the page. */
export function openAt({ environment, path, line }: EnvironmentPlace, editorId: EditorId, way: Way | undefined): void {
  const editor = editorOf(editorId);
  const address = editor === undefined ? undefined : addressIn(editor, environment.name, way, { path, line });
  if (address !== undefined) {
    window.location.assign(address);
  }
}
