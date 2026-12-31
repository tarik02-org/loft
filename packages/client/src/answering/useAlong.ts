import { isAttached, mentionsIn } from "@loft/domain/Mention";
import type { Request } from "@loft/domain/Request";
import { useImperativeHandle, useRef } from "react";

import { filesOf } from "#/answering/useAnswering.ts";
import type { Release } from "#/message/following.ts";
import type { DraftSecret } from "#/message/drafts.ts";
import { NOTHING, speaking } from "#/message/messageDraft.ts";
import { forgetValues, isHeld, sentSecrets } from "#/message/messageSecrets.ts";
import { useMessageDraft } from "#/message/useMessageDraft.ts";
import type { TextField } from "#/message/useMessageDraft.ts";

const attachedIn = (texts: ReadonlyArray<string>) => texts.flatMap((text) => mentionsIn(text).filter(isAttached));

/**
 * Files and secrets that go with an answer: kept, and uploaded, as with a message. The text of that stays empty, as the
 * answer has its own, which may speak of the files. `leaveOut` takes these mentions out of it.
 */
export function useAlong({ id }: Pick<Request, "id">, leaveOut: TextField["leaveOut"], release: Release) {
  const editor = useRef<TextField>(null);
  useImperativeHandle(editor, () => ({ show: () => undefined, leaveOut }));
  const { draft, change, files, add, removeFile, spokenOf, discard } = useMessageDraft({
    name: filesOf(id),
    begins: undefined,
    editor,
    release,
  });
  const secrets = draft?.secrets ?? [];
  return {
    files,
    add,
    removeFile,
    /** Has files go and come back with what the answer says of them. */
    follow: (before: ReadonlyArray<string>, now: ReadonlyArray<string>) => {
      spokenOf({ before: attachedIn(before), now: attachedIn(now) });
    },
    hasFiles: files.length > 0,
    isReady: files.every(({ state }) => state._tag === "Done") && secrets.every(isHeld),
    secrets,
    give: (secret: DraftSecret) => {
      change((current) => ({ ...current, secrets: [...(current.secrets ?? []), secret] }));
    },
    removeSecret: (secret: DraftSecret) => {
      change((current) => ({
        ...current,
        secrets: (current.secrets ?? []).filter(({ key }) => key !== secret.key),
      }));
      forgetValues([secret]);
    },
    /** Words as they are sent, where they speak of the files. */
    saying: speaking(draft ?? NOTHING),
    /** All of it, as the server takes it. */
    sent: {
      attachmentIds: files.flatMap(({ state }) => (state._tag === "Done" ? [state.attachment.id] : [])),
      credentials: sentSecrets(secrets),
    },
    /** Forgets all of it: it was sent, or is not wanted any more. */
    letGo: () => {
      discard();
      forgetValues(secrets);
    },
  };
}
export type Along = ReturnType<typeof useAlong>;
