import * as JsonText from "@loft/utils/JsonText";
import { findToolNamed, toCodemodeIdentifier } from "@earendil-works/pi-codemode/names";
import { discover } from "@earendil-works/pi-codemode/discovery";
import type { Tool, Toolset } from "@loft/engine/Tool";

// What tools a script has, and how it finds them.

const TEXT = { type: "string" } as const;

const toolsIn = (all: ReadonlyArray<Tool | Toolset>) => all.flatMap((one) => ("tools" in one ? one.tools : [one]));

/**
 * By the name that a script calls it by. What a script cannot write in a name becomes `_`, by which two tools could come to
 * one name: then the one that is called so keeps it, and any other gets a number. The order does not count, so that they
 * are the same when a script runs again.
 */
export const toolsByName = (all: ReadonlyArray<Tool | Toolset>): ReadonlyMap<string, Tool> => {
  const named = new Map<string, Tool>();
  const others: Array<Tool> = [];
  for (const tool of toolsIn(all)) {
    if (toCodemodeIdentifier(tool.name) === tool.name) {
      named.set(tool.name, tool);
    } else {
      others.push(tool);
    }
  }
  for (const tool of others.toSorted((one, other) => (one.name < other.name ? -1 : 1))) {
    const plain = toCodemodeIdentifier(tool.name);
    let name = plain;
    for (let count = 2; named.has(name); count += 1) {
      name = `${plain}_${count}`;
    }
    named.set(name, tool);
  }
  return named;
};

/** The one that a script means, who may write a name as it is used to: nothing if that could be several. */
export const toolMeant = (all: ReadonlyArray<Tool | Toolset>, name: string): Tool | undefined =>
  toolsIn(all).find((tool) => tool.name === name) ??
  findToolNamed(
    [...toolsByName(all)].map(([known, tool]) => ({ name: known, tool })),
    name,
  )?.tool;

/** Whether only a script can call it, as requests have no schema of it. */
export const isUnlisted = (all: ReadonlyArray<Tool | Toolset>, tool: Tool): boolean =>
  all.some((one) => "tools" in one && one.isDeferred && one.tools.includes(tool));

const declared = (tool: Tool, name: string, namespace?: string) => ({
  name,
  description: tool.description,
  inputSchema: tool.parameters,
  outputSchema: tool.answers ?? TEXT,
  ...(namespace === undefined ? {} : { namespace }),
});

/** Answers `api(…)`: how tools are called and what they answer, those of a set, or those that a search finds. */
export const findApi = (all: ReadonlyArray<Tool | Toolset>, asked: ReadonlyArray<unknown>): string => {
  const names = new Map([...toolsByName(all)].map(([name, tool]) => [tool, name]));
  const nameOf = (tool: Tool): string => names.get(tool) ?? tool.name;
  const found = discover(
    {
      tools: all.flatMap((one) =>
        "tools" in one ? one.tools.map((tool) => declared(tool, nameOf(tool), one.name)) : [declared(one, nameOf(one))],
      ),
      namespaces: all.flatMap((one) => ("tools" in one ? [{ name: one.name, description: one.description }] : [])),
    },
    "api",
    asked,
  );
  return typeof found === "string" ? found : JsonText.of(found);
};
