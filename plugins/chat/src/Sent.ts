import { makeItemKind } from "@loft/plugin/ItemKind";
import * as FileSize from "@loft/utils/FileSize";
import * as Schema from "effect/Schema";

/** Files that the agent of the thread has sent to one of its places. */
export const Sent = Schema.Struct({
  /** The place, for people: `#harbour`. */
  called: Schema.String,
  /** Only those that got there. */
  files: Schema.Array(Schema.Struct({ name: Schema.String, size: Schema.Finite })),
});
export type Sent = typeof Sent.Type;

export const titleOf = ({ called }: Sent): string => `Sent to ${called}`;
/** `tides.png (16 B)` */
export const said = ({ name, size }: Sent["files"][number]): string => `${name} (${FileSize.say(size)})`;

export const SENT = makeItemKind({
  plugin: "chat",
  name: "sent",
  version: 1,
  data: Sent,
  text: (sent) => `${titleOf(sent)}: ${sent.files.map(said).join(", ")}`,
});
