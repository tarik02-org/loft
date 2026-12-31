import { createRegistry, defineExtension } from "@earendil-works/pi-durable";
import { createFitImagesExtension } from "@earendil-works/pi-durable/images/fit";
import { createToolSearchTool } from "@earendil-works/pi-durable/tool-search";
import type { OpenOptions } from "@loft/engine/Engine";
import type { Toolset } from "@loft/engine/Tool";
import * as Effect from "effect/Effect";

import { toPi } from "./pi.ts";
import type { Steps } from "./steps.ts";
import { registrationsOf, toRegistration } from "./tools.ts";

const toolSearch = {
  ...createToolSearchTool(),
  description:
    "Finds tools that are not listed, by what you want to do, and lists them from your next step on: for single calls. For several, or a part of a long answer, `api({ query })` in a script (`codemode`) finds the same tools by the same names.",
};
/** Those of Pi itself. */
export const OWN_TOOLS: ReadonlySet<string> = new Set([toolSearch.name]);

interface RegistryOptions extends Pick<OpenOptions, "tools" | "toolsets"> {
  readonly steps: Pick<Steps, "calling">;
  readonly processor: Parameters<typeof createFitImagesExtension>[0];
  /** Whether the session closes, and what is interrupted runs again in the next one. */
  readonly isOver: () => boolean;
}

/** What the agent of a session can call, which comes and goes while that is open. */
export const makeToolRegistry = Effect.fnUntraced(function* ({
  tools,
  toolsets,
  steps,
  processor,
  isOver,
}: RegistryOptions) {
  const run = toPi(yield* Effect.context());
  const registry = createRegistry();
  // One image a provider refuses would fail every later request, as the history keeps it.
  registry.install(createFitImagesExtension(processor));
  registry.install(
    defineExtension({ name: "loft", tools: tools.map((tool) => toRegistration(steps.calling(tool), run, isOver)) }),
  );

  let offered: ReadonlyArray<Toolset> | undefined;
  const offer = (wanted: ReadonlyArray<Toolset>): void => {
    // Pi looks at all that waits whenever something is installed.
    if (wanted === offered) {
      return;
    }
    offered = wanted;
    registry.install(
      defineExtension({
        name: "toolsets",
        tools: [
          ...wanted.flatMap((toolset) =>
            registrationsOf({ ...toolset, tools: toolset.tools.map(steps.calling) }, run, isOver),
          ),
          ...(wanted.some(({ isDeferred }) => isDeferred) ? [toolSearch] : []),
        ],
      }),
    );
  };
  offer(toolsets);

  return {
    registry,
    offer,
    isOfLoft: (name: string): boolean =>
      [...tools, ...(offered ?? []).flatMap((toolset) => toolset.tools)].some((tool) => tool.name === name),
  };
});
