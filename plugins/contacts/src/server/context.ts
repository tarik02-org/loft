import { inLine } from "@loft/domain/setOff";
import { Told } from "@loft/plugin/server/Told";
import { Caller } from "@loft/plugin/server/Caller";
import type { Spoken, SpokenPart } from "@loft/plugin/server/Told";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { CONTACTS, isContactId, PERSON, somebodyIn } from "../Contact.ts";
import type { ContactId, ContactLine } from "../Contact.ts";
import { Contacts } from "./Contacts.ts";
import { toldOf } from "./telling.ts";

/** So that a message to a whole team is not mostly about who they are. */
const MOST = 8;
/** For how long an agent waits for a name that has to be asked for. */
const PATIENCE = Duration.millis(1500);

/** Somebody of whom no more may be told than what a message calls them. */
const asNamed = (line: ContactLine, label: string | undefined): ContactLine => ({
  ...line,
  handles: [],
  name: label ?? null,
});

/** Tells agents who wrote a message, and whom it names. */
export const context = Told.addMade(
  Effect.gen(function* () {
    const contacts = yield* Contacts;
    const tellOf = Effect.fnUntraced(function* ({
      writers,
      mentions,
    }: Spoken): Effect.fn.Return<ReadonlyArray<SpokenPart>, never, Caller> {
      /** What the message calls those that it names. */
      const named = new Map<ContactId, string>();
      for (const { plugin, kind, id, label } of mentions) {
        const root = plugin === CONTACTS && kind === PERSON && isContactId(id) ? yield* contacts.rootOf(id) : undefined;
        if (root !== undefined) {
          named.set(root, label);
        }
      }
      const wrote = yield* Effect.forEach(yield* contacts.idsOf(writers), contacts.rootOf);
      const wanted = [...new Set([...wrote.filter((id) => id !== undefined), ...named.keys()])].slice(0, MOST);
      if (wanted.length === 0) {
        return [];
      }
      const { projectId } = yield* Caller;
      const to = yield* contacts.forProject(projectId);
      const lines = (yield* contacts.lines(wanted, to))
        // Whom the message names is known by that already, also where the zone knows nothing else of them.
        .map(({ line, isHere }) => (isHere ? line : asNamed(line, named.get(line.id))))
        // Who wrote the message, and as whom, stands above it already.
        .filter(({ id, isMe, note, handles }) => named.has(id) || isMe || note !== "" || handles.length > 1);
      const names = yield* contacts
        .names(lines, to.zoneId)
        .pipe(Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.succeed(new Map<ContactId, string>()) }));
      return lines.map((line) => {
        const name = line.name ?? names.get(line.id) ?? somebodyIn(line.handles);
        return { id: line.id, title: `About ${inLine(name)}`, text: toldOf(line, name) };
      });
    });
    return [{ id: "people", title: "People", when: "spoken", tellOf }];
  }),
);
