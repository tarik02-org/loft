import type { Client } from "@modelcontextprotocol/client";
import { SkillVerificationError, SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import type { Skill } from "@modelcontextprotocol/client/ext/skills";
import * as Effect from "effect/Effect";

import type { McpLimits } from "./McpLimits.ts";
import { McpSkillRejected, decodeFrontmatter } from "./McpSkills.ts";
import type { McpSkill, McpSkills } from "./McpSkills.ts";
import { fromSdk, mcpErrorOf, readSdk } from "./sdk.ts";
import { cleanLine, cleanText } from "./untrusted.ts";

const REASONS = {
  unlisted: "Unlisted",
  size: "Size",
  digest: "Digest",
  frontmatter: "Frontmatter",
} as const;

const skillOf = (skill: Skill): McpSkill => ({
  uri: skill.uri,
  name: cleanLine(skill.frontmatter.name),
  description: cleanText(skill.frontmatter.description),
  frontmatter: decodeFrontmatter(skill.frontmatter),
  files: skill.resources === "dynamic" ? null : skill.resources.map(({ uri, digest, size }) => ({ uri, digest, size })),
});

const listedOf = ({ uri, frontmatter, files }: McpSkill): Skill => ({
  uri,
  frontmatter,
  resources: files === null ? "dynamic" : files.map((file) => ({ ...file })),
});

export const makeSkills = (client: Client, limits: McpLimits): McpSkills => {
  const skills = new SkillsClient(client, { skipInvalid: true });
  return {
    list: fromSdk((signal) => skills.list(undefined, { signal, timeout: limits.answerMs })).pipe(
      Effect.flatMap((listing) =>
        readSdk(() => ({
          skills: listing.skills.map(skillOf),
          leftOut: listing.invalid.map(({ uri, index }) => cleanLine(uri ?? `#${index}`)),
        })),
      ),
    ),
    read: Effect.fn("McpSkills.read")(function* (skill, file) {
      const read = yield* Effect.tryPromise({
        try: (signal) => skills.read(listedOf(skill), file, { signal, timeout: limits.answerMs }),
        catch: (error) =>
          error instanceof SkillVerificationError
            ? new McpSkillRejected({ uri: error.uri, reason: REASONS[error.reason] })
            : mcpErrorOf(error),
      });
      return {
        uri: read.uri,
        mimeType: read.mimeType ?? null,
        bytes: read.bytes,
        body: read.body ?? null,
      };
    }),
  };
};
