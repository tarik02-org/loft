import type { Toolset } from "@loft/engine/Tool";

/** The tools that wait in these sets, by what they are for: `` `schedule`, `end_schedule` (work for later) ``. */
export const unlistedIn = (toolsets: ReadonlyArray<Toolset>): ReadonlyArray<string> => {
  const rare = toolsets.flatMap(({ isDeferred, tools }) => (isDeferred ? tools : []));
  return [...Map.groupBy(rare, ({ rareFor }) => rareFor)].map(
    ([what, tools]) => `${tools.map(({ name }) => `\`${name}\``).join(", ")} (${what})`,
  );
};

/** What an agent is told of Loft's own tools that wait. What is said of those of plugins goes by it too. */
export const tellUnlisted = (toolsets: ReadonlyArray<Toolset>): string => {
  const rare = unlistedIn(toolsets);
  return rare.length === 0
    ? ""
    : [
        "# Tools that are not listed",
        "",
        `You have some tools that only a script (\`codemode\`) can call at once, as few tasks need them. There \`await api("${toolsets.flatMap(({ tools }) => tools)[0]?.name}", …)\` shows how they are called, and \`tools.<name>\` calls them. Whatever tells you to use one means it so. These are Loft's own:`,
        "",
        ...rare.map((line) => `- ${line}`),
      ].join("\n");
};
