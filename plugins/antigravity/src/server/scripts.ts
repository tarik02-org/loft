import { sh, workDirectoryOf } from "@loft/plugin/server/HarnessHome";
import { toolsThere } from "@loft/plugin/server/HarnessTools";
import * as Schema from "effect/Schema";

import { PLUGIN, SERVER } from "./updates.ts";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** Its own folder in a home. */
const OWN = ".gemini";

/** The longest name that an agent of Antigravity has here, by that of Loft's session. */
export const agentOf = (session: string): string => `loft-${session}`;
export const directoryOf = workDirectoryOf;

/**
 * A plugin of Antigravity with Loft's tools, the same for all sessions: each has a process of its own, whose variable says
 * where its tools are. Given with the session instead, a call would end after three minutes, and one may wait for a person.
 */
const TOOLS = encode({
  mcpServers: {
    [SERVER]: { command: toolsThere()[0], args: toolsThere().slice(1), timeoutSeconds: -1 },
  },
});
const MANIFEST = encode({ name: PLUGIN, version: "1.0.0", description: "The tools of Loft" });

/** An agent of Antigravity that has nothing of its own: no prompt, no tools, and nothing that a person has set up there. */
const agent = (session: string): string => `---
name: ${agentOf(session)}
description: An agent of Loft
mainAgent: true
subagent: false
excludeDefaultComponents: true
inheritCustomizations: false
tools: []
plugins: ["../plugins/${PLUGIN}"]
---
`;

/** Writes what an agent is. Its instructions come as the input. */
export const configure = (folder: string, session: string): ReadonlyArray<string> =>
  sh(
    String.raw`umask 077
config=$1/home/${OWN}/config work=$2 agent=$3
mkdir -p "$work" "$config/agents" "$config/plugins/${PLUGIN}" || exit 1
write() { tmp="$1.new.$$"; cat > "$tmp" && mv "$tmp" "$1" || { rm -f "$tmp"; return 1; }; }
{ printf '%s' "$4"; cat; } | write "$config/agents/$agent.md" || exit 1
printf '%s' "$5" | write "$config/plugins/${PLUGIN}/plugin.json" || exit 1
printf '%s' "$6" | write "$config/plugins/${PLUGIN}/mcp_config.json"`,
    folder,
    directoryOf(folder, session),
    agentOf(session),
    agent(session),
    MANIFEST,
    TOOLS,
  );

/** Takes away what Loft has put there for a session, and the conversation, by the names of both. */
export const tidy = (folder: string, session: string, there: string): ReadonlyArray<string> =>
  sh(
    String.raw`own=$1/home/${OWN} work=$2 agent=$3 there=$4
rm -f "$work/in" "$work/out" "$own/config/agents/$agent.md"; rmdir "$work" 2>/dev/null
[ -n "$there" ] || exit 0
data=$own/antigravity-cli
for one in db db-wal db-shm; do rm -f "$data/conversations/$there.$one"; done
rm -f "$data/annotations/$there.pbtxt"
rm -rf "$data/brain/$there"
exit 0`,
    folder,
    directoryOf(folder, session),
    agentOf(session),
    // It is a name of the program's, and goes into a path.
    /^[\w-]+$/.test(there) ? there : "",
  );
