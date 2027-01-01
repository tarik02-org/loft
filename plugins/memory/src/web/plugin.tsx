import { Blocks } from "@loft/plugin/web/Blocks";
import { Looks } from "@loft/plugin/web/Looks";
import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { NotebookPenIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Client, within } from "../client/memory.ts";
import { memoryClient } from "../client/plugin.ts";
import { MEMORY_CALL_VIEWS } from "./CallViews.tsx";
import { MemoriesFound } from "./MemoriesFound.ts";
import { PARTS } from "./parts.ts";
import { ProjectMemories } from "./ProjectMemories.tsx";
import { makeRegularly, withRegularly } from "./regularly.ts";
import { aboutThings, remember, remembered, remembering } from "./remembering.tsx";

const Memories = later(() => import("./Memories.tsx").then((file) => file.Memories));

/** What agents remember, in the app: on a page of its own, on pages of projects, and at messages. */
export const memoryWebPlugin = WebPlugin.drawn(memoryClient, {
  layer: Layer.unwrap(
    Effect.gen(function* () {
      const inClient = within(yield* Client);
      const inRegularly = withRegularly(yield* makeRegularly);
      const inMemory = (node: ReactNode) => inClient(inRegularly(node));
      return Layer.mergeAll(
        Pages.add({
          at: "app",
          title: "Memory",
          approvalsFor: "memory.change",
          icon: NotebookPenIcon,
          words: "remember notes facts pin",
          parts: Object.values(PARTS),
          Things: (props) => inMemory(<MemoriesFound {...props} />),
          body: () => inMemory(<Memories />),
        }),
        Blocks.add({ at: "project", body: ({ project }) => inMemory(<ProjectMemories project={project} />) }),
        Looks.add({ of: "call", views: MEMORY_CALL_VIEWS }),
        remember(inMemory),
        remembering(inMemory),
        remembered(inMemory),
        aboutThings(inMemory),
      );
    }),
  ),
});

export default memoryWebPlugin;
