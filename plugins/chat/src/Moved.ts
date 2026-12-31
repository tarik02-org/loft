import { renderMention } from "@loft/domain/Mention";
import { ThreadId } from "@loft/domain/Thread";
import { makeItemKind } from "@loft/plugin/ItemKind";
import * as Schema from "effect/Schema";

/** That a place goes to another thread now, as both threads show it. */
export const Moved = Schema.Struct({
  /** Of what was moved, by which the person can take it back. */
  id: Schema.String,
  way: Schema.Literals([
    /** From this thread to the other one. */
    "handedOn",
    /** From the other one to this. */
    "came",
    /** The person took it back: from the other one to this, and from this to the other one. */
    "back",
    "left",
  ]),
  /** Set where a channel stayed, and only what this message in it is about goes on elsewhere. */
  about: Schema.optionalKey(Schema.String),
  /** The place, for people: `#harbour`. */
  called: Schema.String,
  /** The short name that the agent of this thread has or had for it. */
  name: Schema.String,
  /** The other thread, with its title as it was then. */
  threadId: ThreadId,
  title: Schema.String,
});
export type Moved = typeof Moved.Type;

/** In a line, for people. */
export const saysOf = ({ way, called, title, about }: Moved): string => {
  switch (way) {
    case "handedOn":
      return about === undefined ? `${called} goes on in “${title}”` : `“${about}” in ${called} goes on in “${title}”`;
    case "came":
      return `${called} came here from “${title}”`;
    case "back":
      return `${called} is back here`;
    case "left":
      return `${called} went back to “${title}”`;
  }
};
/** What the agent of the thread has to know of it. */
const tells = ({ way, name, threadId, title, about }: Moved): string => {
  const other = renderMention({ kind: "thread", id: threadId, label: title });
  if (way === "handedOn" && about !== undefined) {
    return `What is written below that message goes to the agent of ${other}. You have "${name}" itself as before.`;
  }
  switch (way) {
    case "handedOn":
    case "left":
      return `What is written there goes to the agent of ${other} from now on, and not to you. You have no place "${name}" any more.`;
    case "came":
      return `This conversation was handed on to you from ${other}. That is done: do not hand it on for what is said of that below. What was said there before stands above the next message. Go on with what it is about, and answer in "${name}".`;
    case "back":
      return `The person took it back from ${other}. What is written there comes to you again, and you answer it in "${name}".`;
  }
};

export const MOVED = makeItemKind({
  plugin: "chat",
  name: "moved",
  version: 1,
  data: Moved,
  text: (moved) => [saysOf(moved), tells(moved)].join("\n"),
});
