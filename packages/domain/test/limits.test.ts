import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { ENVIRONMENT_NAME, EnvironmentName } from "../src/Environment.ts";
import { CREDENTIAL_NAME, CredentialName } from "../src/Keychain.ts";
import { MCP_SERVER_NAME, McpServerName } from "../src/McpServer.ts";
import { PROVIDER_NAME, ProviderName } from "../src/Provider.ts";
import { SKILL_NAME, SkillName } from "../src/Skill.ts";
import { TEMPLATE_NAME, TemplateName } from "../src/Template.ts";

it.each([
  ["provider", PROVIDER_NAME, Schema.is(ProviderName), 41],
  ["environment", ENVIRONMENT_NAME, Schema.is(EnvironmentName), 41],
  ["server", MCP_SERVER_NAME, Schema.is(McpServerName), 31],
  ["template", TEMPLATE_NAME, Schema.is(TemplateName), 31],
  ["credential", CREDENTIAL_NAME, Schema.is(CredentialName), 101],
  ["skill", SKILL_NAME, Schema.is(SkillName), 64],
] as const)("has a field take the names of a %s that the server takes", (_what, shape, isTaken, longest) => {
  // As browsers read a pattern.
  const pattern = new RegExp(`^(?:${shape.pattern})$`, "v");
  const fits = (name: string) => pattern.test(name) && name.length <= shape.maxLength;
  for (const name of ["a", "0", "cpa", "work-2", "a".repeat(longest)]) {
    expect([name, isTaken(name), fits(name)]).toEqual([name, true, true]);
  }
  for (const name of ["", "-a", "Cpa", "a b", "a/b", "é", "a\n", "a".repeat(longest + 1)]) {
    expect([name, isTaken(name), fits(name)]).toEqual([name, false, false]);
  }
});
