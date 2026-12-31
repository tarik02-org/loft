import type { Mark } from "./store/marks.ts";
import type { OpenPlace } from "./firstPlaces.ts";
import type { Tie } from "./store/ties.ts";
import { placeNamed, slugOf } from "../names.ts";
import { isPersonsOwn, isSilence, mayWriteFirst, mayWriteToPerson } from "./telling.ts";
import type { SaidReply, TurnNow } from "./telling.ts";

/** Where a reply goes, if it may. */
export type Target =
  | { readonly _tag: "Place"; readonly tie: Tie; readonly place: string }
  | { readonly _tag: "Nobody" }
  /** The agent is told why. */
  | {
      readonly _tag: "Refused";
      readonly why: string;
      readonly called: string;
      readonly name: string;
      /** For people, where it is not for the place. */
      readonly reason?: string;
    };

/**
 * Decides whether a reply may go where its agent wants it. A place that the turn is from is always answered, and that of
 * the person alone always hears what its thread has to say. Any other
 * place of the thread hears something only at the word of the person alone: whatever somebody else writes, or has the
 * agent read, it brings nothing out of the place that it is in. So it is an answer only to a message of the very place that
 * it goes to. `marked` are those that it names, wherever they are.
 */
export function targetOf(
  reply: SaidReply,
  turn: TurnNow,
  ties: ReadonlyArray<OpenPlace>,
  marked: ReadonlyArray<Pick<Mark, "id" | "tieId">> = [],
): Target {
  if (isSilence(reply)) {
    return { _tag: "Nobody" };
  }
  const isPersons = isPersonsOwn(turn);
  const refused = (why: string): Extract<Target, { readonly _tag: "Refused" }> => ({
    _tag: "Refused",
    why,
    called: tie?.called ?? `“${reply.to}”`,
    name: slugOf(reply.to),
  });
  const tie = placeNamed(ties, reply.to);
  const isReached = ({ id, isFirst, isOwners, isOnAsk }: OpenPlace) =>
    isOnAsk
      ? mayWriteToPerson(turn) || turn.places.includes(id)
      : isOwners || (isFirst ? mayWriteFirst(turn) : isPersons || turn.places.includes(id));
  const known = ties.filter(isReached).map(({ name }) => `"${name}"`);
  if (tie === undefined || !isReached(tie)) {
    const may =
      known.length === 0 ? "This turn is from no place, so nothing can be sent." : `It can go to ${known.join(", ")}.`;
    return refused(
      tie === undefined
        ? `There is no place "${slugOf(reply.to)}" in this conversation. ${may}`
        : `"${tie.name}" is not where this turn is from, and only the person you work for can have you write elsewhere. ${may}`,
    );
  }
  if (reply.reaction?.emoji === "") {
    return refused("Say with `with` which reaction it is to be, or with `without` which one you take back.");
  }
  if (reply.on !== undefined) {
    return marked.some(({ id, tieId }) => id === reply.on && tieId === tie.id)
      ? { _tag: "Place", tie, place: tie.place }
      : {
          ...refused(
            `There is no message "${reply.on}" in "${tie.name}". Take what a message from there has as \`message\`, or leave \`on\` out.`,
          ),
          reason: "There is no such message there.",
        };
  }
  if (reply.isInChannel && tie.channel !== tie.place && !isPersons && !tie.isOwners) {
    return refused("Only the person you work for can have you write into the channel itself. Answer in its thread.");
  }
  // Whoever has it forwarded may not be able to read it where it stands, so it does not go by where it goes to alone.
  const mayHave = (name: string) => {
    const from = marked.find(({ id }) => id === name)?.tieId;
    return ties.some(({ id }) => id === from) && (isPersons || turn.places.some((key) => key === from));
  };
  const kept = reply.forwards?.find((name) => !mayHave(name));
  if (kept !== undefined || reply.forwards?.length === 0) {
    return {
      ...refused(
        kept === undefined
          ? "Say with `on` which messages are to be forwarded."
          : `Message "${kept}" was not forwarded: it is not in this conversation, or not from where this turn is from, and only the person you work for can have you forward from one place to another.`,
      ),
      reason: "It is from another place, or not there.",
    };
  }
  return { _tag: "Place", tie, place: reply.isInChannel ? tie.channel : tie.place };
}
