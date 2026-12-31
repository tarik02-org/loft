import { useStart } from "@loft/plugin/client/start";
import type { PickedFile } from "@loft/client/connection/place";
import type { MessageDraft } from "@loft/client/message/drafts";
import { withFolder } from "@loft/client/message/messageDraft";
import { useComputers, useEnvironments } from "@loft/client/queries/lists";
import { isGiven, ticketOf } from "@loft/domain/Computer";
import type { Mention } from "@loft/domain/Mention";
import * as Effect from "effect/Effect";

import { useThisComputer } from "#/components/environments/useThisComputer.ts";
import { host } from "#/host/here.ts";

interface GivenFilesOptions {
  readonly add: (files: Iterable<PickedFile>) => ReadonlyArray<Mention>;
  readonly change: (to: (current: MessageDraft) => MessageDraft) => unknown;
  /** Says of something that it does not go with the message. */
  readonly refuse: (name: string, why: string) => void;
}

const NO_RULES = { folders: [] };

/** Has agents read it where it is. */
const give = (file: File) =>
  Effect.promise(() => host.computer?.give?.(file).catch(() => undefined) ?? Promise.resolve(undefined));

/**
 * Takes what a person drops on a message or chooses for it. What is on a computer that agents work on is said with its
 * place, as it may stay there: they get to read it by being dropped, if they do not yet. Answers with what the text is to
 * say of the files.
 */
export function useGivenFiles({ add, change, refuse }: GivenFilesOptions) {
  const key = useThisComputer()?.key ?? null;
  const computer = useComputers().find((one) => one.key === key && one.state === "Connected");
  const environment = useEnvironments().find(({ id }) => id === computer?.environmentId);

  const placeOf = (file: File) => {
    const path = host.computer?.pathOf(file);
    return path !== undefined && environment !== undefined ? { environmentId: environment.id, path } : undefined;
  };
  /** Whether an agent finds it there. */
  const isThere = (path: string) =>
    isGiven(computer?.rules ?? NO_RULES, path) || ticketOf(computer?.tickets ?? [], path) !== undefined;
  const start = useStart();
  const addFolder = (folder: File) => {
    const at = placeOf(folder);
    if (at === undefined || environment === undefined) {
      refuse(folder.name, "Folders can't be uploaded");
      return;
    }
    const giving = isThere(at.path) ? Effect.succeed({ _tag: "Given", path: at.path } as const) : give(folder);
    start(
      Effect.map(giving, (given) => {
        if (given?._tag === "Given") {
          change((draft) => withFolder(draft, { ...at, path: given.path, environment: environment.name }));
        } else {
          refuse(folder.name, given?.why ?? `Agents can't access it on ${environment.name}`);
        }
      }),
    );
  };
  const addFiles = (files: Iterable<File>) =>
    add(
      [...files].map((file) => {
        const at = placeOf(file);
        return at === undefined
          ? file
          : Object.assign(file, {
              at,
              give: Effect.map(give(file), (given) => (given?._tag === "Given" ? given.path : undefined)),
            });
      }),
    );
  return {
    addFiles,
    drop: ({ items }: DataTransfer) => {
      const files: Array<File> = [];
      for (const item of items) {
        const file = item.kind === "file" ? item.getAsFile() : null;
        if (file === null) {
          continue;
        }
        if (item.webkitGetAsEntry()?.isDirectory !== true) {
          files.push(file);
          continue;
        }
        addFolder(file);
      }
      return addFiles(files);
    },
  };
}
