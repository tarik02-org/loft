import type { NotFound, Rejected } from "@loft/domain/error";
import type { AnswerFoundServers, FoundMcpServer } from "@loft/domain/McpFile";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * The MCP servers that files in the folders of projects name, such as `.mcp.json`. To read these starts nothing, asks no
 * server and wakes no environment: a file comes from whoever writes to the repository.
 */
export class FoundServers extends Context.Service<
  FoundServers,
  {
    /** Reads the files as they are now. Those of an environment that does not answer are left out. */
    readonly of: (id: ProjectId) => Effect.Effect<ReadonlyArray<FoundMcpServer>, NotFound>;
    /**
     * Adds some to the project, as a person has agreed, and remembers of all what was said. It fails if one is another by now than the one that
     * somebody has agreed to. Those before it are there then.
     */
    readonly answer: (said: AnswerFoundServers) => Effect.Effect<void, NotFound | Rejected>;
  }
>()("@loft/server/mcp/FoundServers") {}
