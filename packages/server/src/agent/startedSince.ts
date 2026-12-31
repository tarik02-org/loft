import { renderMention } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import type { Changed, ToldLast } from "@loft/plugin/server/Told";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Fate } from "../threads/begunWork.ts";
import type { BegunWork } from "../threads/begunWork.ts";
import { Threads } from "../threads/Threads.ts";

/** What became of each by its thread, but for what goes on. */
const Known = Schema.Record(Schema.String, Fate);
const readKnown = Schema.decodeUnknownOption(Known);

/** Of what became of work in the same way, so many are named. */
const MOST = 10;
/** The one that matters most first. Where Loft does not know who did it, it is not said. */
const SAID = { deleted: "Deleted by the person", stopped: "Stopped", settled: "Settled by the person" } as const;

const nameOf = ({ isProject, projectId, project, threadId, title }: BegunWork): string =>
  isProject
    ? renderMention({ kind: "project", id: projectId, label: project })
    : renderMention({ kind: "thread", id: threadId, label: title });

/** What an agent does not know yet of what it has started. */
export function startedNews(
  begun: ReadonlyArray<BegunWork>,
  { known, isForOutside }: Pick<ToldLast, "known" | "isForOutside">,
): Changed {
  const before = known === undefined ? undefined : Option.getOrUndefined(readKnown(known));
  const now = Object.fromEntries(
    begun.flatMap(({ threadId, fate }) => (fate === "goesOn" ? [] : [[threadId, fate] as const])),
  );
  if (before === undefined) {
    return { text: "", known: now };
  }
  if (isForOutside) {
    return { text: "", known: before };
  }
  const news = begun.filter(({ threadId, fate }) => before[threadId] !== fate);
  const lines = (["deleted", "stopped", "settled"] as const).flatMap((fate) => {
    const names = news.filter((one) => one.fate === fate).map(nameOf);
    const more = names.length > MOST ? `, and ${names.length - MOST} more` : "";
    return names.length === 0 ? [] : [`- ${SAID[fate]}: ${names.slice(0, MOST).join(", ")}${more}`];
  });
  return { text: lines.join("\n"), known: now };
}

/** Tells the agent of a thread what the person did with what it has started, as a plugin tells what has changed. */
export const startedSince = (id: ThreadId) =>
  Effect.map(Threads, ({ begunWork }) => ({
    plugin: PluginId.make("loft"),
    name: "Loft",
    id: "started",
    title: "What you have started",
    when: "changes" as const,
    tellSince: (last: ToldLast) => Effect.map(begunWork(id), (begun) => startedNews(begun, last)),
  }));
