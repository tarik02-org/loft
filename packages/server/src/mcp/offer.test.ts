import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";

import { describeServers } from "./offer.ts";

const lineOf = (title: string) =>
  describeServers([
    {
      server: {
        name: McpServerName.make("silpo"),
        title,
        at: atAddress("https://silpo.example/mcp"),
        signIn: { _tag: "None" },
        zones: NO_ZONE,
      },
      known: { seen: null, problem: null },
      tools: [],
      isDeferred: false,
    },
  ]).join("\n");

it("tells an agent what the person calls a server, beside the name to call it by", () => {
  expect(lineOf("Сільпо")).toBe('- `silpo`, which the person calls "Сільпо": 0 tools.');
  expect(lineOf("silpo")).toBe("- `silpo`: 0 tools.");
  // Nothing in a title can end the quote.
  expect(lineOf('My "shop"\nand more')).toBe("- `silpo`, which the person calls \"My 'shop' and more\": 0 tools.");
});
