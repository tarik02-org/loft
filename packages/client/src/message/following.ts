import type { Attachment } from "@loft/domain/Attachment";

import {
  attachedIn,
  followed,
  keyOfThing,
  namesOf,
  thingNamed,
  withoutNamed,
  withoutThing,
} from "#/message/attached.ts";
import type { SpokenOf, Thing } from "#/message/attached.ts";
import { bringAlong } from "#/message/comingAlong.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { changeMessage, messageNow } from "#/message/messageDraft.ts";
import type { DraftPlace } from "#/message/messageDraft.ts";
import { uploadsHere } from "#/message/uploads.ts";

const withoutNames = <Said extends { readonly comment: string }>(
  all: ReadonlyArray<Said>,
  names: ReadonlyArray<string>,
) => all.map((one) => Object.assign({}, one, { comment: withoutNamed(one.comment, names) }));

/** Has agents read a file no more that stayed where it is, now that no message has it. Says so if they did. */
export type Release = (file: Pick<Attachment, "id">, onReleased: () => void) => void;

/** Has files and captures go and come back with what the text of a message says of them, for as long as it is written. */
export function followingIn(place: DraftPlace) {
  let release: Release | undefined;
  /** For when the person undoes that. */
  const takenOut = new Map<string, Thing>();
  const keep = (thing: Thing) => {
    for (const name of namesOf(thing)) {
      takenOut.set(name, thing);
    }
  };
  const setAside = (thing: Thing) => {
    keep(thing);
    uploadsHere.setAside(place, keyOfThing(thing));
    if (thing._tag === "File") {
      release?.(thing.file, () => {
        // It has to be given anew.
        const { name, size } = thing.file;
        keep({ ...thing, _tag: "Coming", file: { id: keyOfThing(thing), name, size, of: null } });
      });
    }
  };
  const follow = (to: MessageDraft, change: SpokenOf): MessageDraft => {
    const { draft, gone, back, missing } = followed(to, change, takenOut);
    changeMessage(place, () => draft);
    gone.forEach(setAside);
    for (const thing of back) {
      if (thing._tag !== "File") {
        uploadsHere.bringBack(place, keyOfThing(thing));
      }
    }
    for (const mention of missing) {
      bringAlong(place, mention);
    }
    return draft;
  };
  return {
    releaseBy: (by: Release): void => {
      release = by;
    },
    /** Changes what the person says, and with it what that speaks of. */
    edit: (to: (current: MessageDraft) => MessageDraft): MessageDraft => {
      const current = messageNow(place);
      const after = to(current);
      return follow(after, { before: attachedIn(current), now: attachedIn(after) });
    },
    /** The same where the text is kept elsewhere. */
    spokenOf: (change: SpokenOf): void => {
      follow(messageNow(place), change);
    },
    /**
     * Takes a file or a capture out, also of what is said beside the text. Answers with what the text calls it, which has
     * to go from there too; with nothing if there was no such thing.
     */
    takeOut: (name: string): ReadonlyArray<string> => {
      const thing = thingNamed(messageNow(place), name);
      if (thing === undefined) {
        return [];
      }
      const names = namesOf(thing);
      setAside(thing);
      changeMessage(place, (current) => {
        const { citations, lineComments, ...rest } = withoutThing(current, thing);
        return {
          ...rest,
          ...(citations === undefined ? {} : { citations: withoutNames(citations, names) }),
          ...(lineComments === undefined ? {} : { lineComments: withoutNames(lineComments, names) }),
        };
      });
      return names;
    },
  };
}
