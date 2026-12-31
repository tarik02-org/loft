import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as JsonText from "@loft/utils/JsonText";

// A server that is a program, which tests have Node run. It prints more than it should, as many do.

// Read as a program does that knows nothing of Loft.
const { TIDE = null, TOKEN = null } = process.env;
const nothing = fromJsonSchema<Record<string, unknown>>({ type: "object", properties: {} });

process.stdout.write("Listening\n");
process.stderr.write("It begins\n");
serveStdio(() => {
  const server = new McpServer({ name: "tides", title: "Tides", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.registerTool(
    "where",
    { description: "Where it runs, and with what.", inputSchema: nothing, annotations: { readOnlyHint: true } },
    () => ({
      content: [{ type: "text", text: JsonText.of({ cwd: process.cwd(), pid: process.pid, TIDE, TOKEN }) }],
    }),
  );
  // It never answers, and says when it was asked.
  server.registerTool("wait", { inputSchema: nothing }, () => {
    process.stderr.write("It waits\n");
    return Promise.withResolvers<never>().promise;
  });
  server.registerTool("quit", { inputSchema: nothing }, () => {
    process.stderr.write(`No more of ${TOKEN ?? "it"}\n`);
    process.exit(3);
  });
  return server;
});
