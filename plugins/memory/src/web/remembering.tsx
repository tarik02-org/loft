import type * as Project from "@loft/domain/Project";
import { Abouts } from "@loft/plugin/web/About";
import type { AboutThingsProps } from "@loft/plugin/web/About";
import { makeCommand, useCommand } from "@loft/plugin/client/Command";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Commands } from "@loft/plugin/web/Commands";
import { Entries } from "@loft/plugin/web/Entries";
import type { Passage } from "@loft/plugin/web/Entries";
import { Listed } from "@loft/plugin/web/Listed";
import type { Listing } from "@loft/plugin/web/Listed";
import { DialogPresence } from "@loft/ui/dialogs";
import { bring } from "@loft/ui/later";
import { useStart } from "@loft/plugin/client/start";
import { orTell, tell } from "@loft/plugin/client/tell";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { NotebookPenIcon } from "lucide-react";
import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { MemoryId } from "../Memory.ts";
import type { MemoryScope } from "../Memory.ts";
import { useApplyMemories, useMemoriesWith, useRemembered } from "../client/memory.ts";
import { MemoryDialog } from "./dialog.ts";

/** Gives what it draws the plugin's way to the server. */
type InMemory = (node: ReactNode) => ReactNode;
type MarkOf = Extract<Listing, { readonly at: "message" }>;

/** As agents do: for all beside it too, where it is inside something. */
const usualScope = ({ id, parentId, zoneId }: Project.Project): MemoryScope => ({
  _tag: "Project",
  zoneId,
  projectId: parentId ?? id,
});

export const REMEMBER = makeCommand({
  plugin: "memory",
  name: "remember",
  title: "Remember something for the project",
  group: "This thread",
  keys: [],
  slash: { word: "remember", takes: "what", isChoice: true },
});

/** With a library that names things, which the first page does without. */
const loadNaming = bring(() => import("./rememberedAs.ts").then(({ rememberedAs }) => rememberedAs));

/** Keeps what a person has written behind the command, and asks for all of it where they wrote nothing. */
function Remember({ thread, project }: Pick<Passage, "thread" | "project">) {
  const apply = useApplyMemories();
  const [isAsking, setIsAsking] = useState(false);
  const start = useStart();
  const scope = usualScope(project);
  useCommand(REMEMBER, (called) => {
    const words = called?.text.trim() ?? "";
    if (words === "") {
      setIsAsking(true);
      return;
    }
    start(
      loadNaming.pipe(
        Effect.map((rememberedAs) => rememberedAs(words, "person")),
        Effect.tap((said) => apply.run({ message: `Add ${said.name}`, changes: [{ _tag: "Create", ...said, scope }] })),
        tell(({ description }) => `Remembered: ${description}`),
        Effect.tapError(() => Effect.sync(() => called?.giveBack())),
        orTell("Couldn't save the memory"),
      ),
    );
  });
  return (
    <DialogPresence>
      {isAsking ? (
        <MemoryDialog
          key={thread.id}
          scope={scope}
          onClose={() => {
            setIsAsking(false);
          }}
        />
      ) : undefined}
    </DialogPresence>
  );
}
/** `/remember` in the message field of a thread. */
export const remembering = (inMemory: InMemory) =>
  Layer.mergeAll(
    Commands.add({ command: REMEMBER }),
    Blocks.add({ at: "thread.open", body: (props) => inMemory(<Remember {...props} />) }),
  );

/** What a person wants to be remembered from a thread. */
export const remember = (inMemory: InMemory) =>
  Entries.add({
    at: "passage",
    label: "Remember this…",
    icon: NotebookPenIcon,
    Dialog: ({ passage: { reference, project }, onClose }) =>
      inMemory(<MemoryDialog from={{ reference, scope: usualScope(project) }} onClose={onClose} />),
  });

const RememberedFrom = ({ threadId, position, children }: ComponentProps<MarkOf["Things"]>) =>
  children(
    useRemembered(threadId)
      .filter((one) => one.position === position)
      .map(({ memoryId, name }) => ({ id: memoryId, name })),
  );

/** What was remembered from it. */
export const remembered = (inMemory: InMemory) =>
  Listed.add({
    at: "message",
    title: "Remembered",
    icon: NotebookPenIcon,
    Things: (props) => inMemory(<RememberedFrom {...props} />),
    Dialog: ({ id, onClose }) => inMemory(<MemoryDialog memoryId={MemoryId.make(id)} onClose={onClose} />),
  });

const MemoriesWith = ({ links, children }: AboutThingsProps) =>
  children(useMemoriesWith(links).map(({ id, name, description }) => ({ id, name, detail: description })));

/** What was remembered of a thing that another plugin shows, such as a person. */
export const aboutThings = (inMemory: InMemory) =>
  Abouts.add({
    title: "Memories",
    Things: (props) => inMemory(<MemoriesWith {...props} />),
    Dialog: ({ id, onClose }) => inMemory(<MemoryDialog memoryId={MemoryId.make(id)} onClose={onClose} />),
  });
