import { makeItemKind } from "@loft/plugin/ItemKind";
import * as Schema from "effect/Schema";

/** What a thread is told of something that it waits for. */
const Notice = Schema.Struct({
  cluster: Schema.String,
  /** `shop/Deployment/web` */
  resource: Schema.String,
  /** `lost`: Loft can't look there any more. */
  state: Schema.Literals(["ready", "failed", "gone", "lost"]),
  reason: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  /** What the agent wanted to do then. */
  note: Schema.String,
});
export type Notice = typeof Notice.Type;

export const STATES: Readonly<Record<Notice["state"], string>> = {
  ready: "ready",
  failed: "failed",
  gone: "deleted",
  lost: "no longer watched",
};
export const summaryOf = ({ state, reason }: Pick<Notice, "state" | "reason">): string =>
  [STATES[state], ...(reason === undefined ? [] : [reason])].join(", ");

export const NOTICE = makeItemKind({
  plugin: "kubernetes",
  name: "notice",
  version: 1,
  data: Notice,
  text: (data) =>
    [
      `${data.resource} in ${data.cluster}`,
      summaryOf(data),
      ...(data.message === undefined ? [] : [data.message]),
      data.note,
    ].join("\n"),
});
