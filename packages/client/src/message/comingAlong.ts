import { AttachmentId } from "@loft/domain/Attachment";
import type { Mention } from "@loft/domain/Mention";

import { namesOf, thingsIn, withThing } from "#/message/attached.ts";
import type { Thing } from "#/message/attached.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { changeMessage } from "#/message/messageDraft.ts";
import type { DraftPlace } from "#/message/messageDraft.ts";
import { uploadsHere } from "#/message/uploads.ts";

// Text that speaks of files is copied from one message into another, and they come along. Each message has files of its
// own, as these belong to its project.

/** What messages that were written on this page had with them, by what their texts call it. */
const seenHere = new Map<string, Thing>();
export function noteSeen(draft: MessageDraft): void {
  for (const thing of thingsIn(draft)) {
    for (const name of namesOf(thing)) {
      seenHere.set(name, thing);
    }
  }
}

/** By which another window finds a file that is spoken of here: its ID, once it has one. */
export const sentNameOf = (name: string): string => {
  const thing = seenHere.get(name);
  return thing?._tag === "File" ? thing.file.id : name;
};

/** Whether a message can have what a mention speaks of that is put into its text. */
export const canComeAlong = ({ kind, id }: Mention): boolean => kind === "attachment" || seenHere.has(id);

/** Has a message have it too. */
export function bringAlong(place: DraftPlace, { id: name, kind, label }: Mention): void {
  const thing = seenHere.get(name);
  if (thing?._tag === "Capture") {
    // With all of its files to come. One that does not is told as missing.
    changeMessage(place, (current) => withThing(current, { ...thing, capture: { ...thing.capture, files: [] } }));
    for (const file of thing.capture.files) {
      uploadsHere.again(place, file, { of: name });
    }
    for (const { id } of thing.coming) {
      uploadsHere.alsoFor(place, id, name);
    }
  } else if (kind === "attachment" && !uploadsHere.alsoFor(place, name, null)) {
    if (thing?._tag === "Coming") {
      changeMessage(place, (current) => withThing(current, thing));
    } else {
      // The server knows by the ID what it is.
      uploadsHere.again(place, thing?.file ?? { id: AttachmentId.make(name), name: label, size: 0 }, { key: name });
    }
  }
}
