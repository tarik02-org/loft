import * as JsonText from "@loft/utils/JsonText";
import { McpServer, fromJsonSchema, inputRequired, inputResponse } from "@modelcontextprotocol/server";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";

import type { JsonObject } from "../McpContent.ts";

export interface WorkshopTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: JsonObject;
  /** What it says, instead of only that it was called. */
  readonly answer?: (input: Record<string, unknown>) => Effect.Effect<string | Pictured>;
}
export interface Pictured {
  readonly text: string;
  readonly pictures: ReadonlyArray<Uint8Array>;
}

/** What a test changes on a server's side while it runs, and sees there. */
export const makeWorkshop = () => ({
  /** The calls that came in, in their order: `name {arguments}`. */
  calls: Array.of<string>(),
  /** Those of the tools that wait, which end once they are let go. */
  waiting: new Set<() => void>(),
  cancelled: 0,
  tools: Array.of<WorkshopTool>(),
  instructions: "",
});
export type Workshop = ReturnType<typeof makeWorkshop>;

export const letGo = (workshop: Workshop): void => {
  for (const go of workshop.waiting) {
    go();
  }
};

const text = (said: string) => ({ content: [{ type: "text" as const, text: said }] });

const pictured = ({ text: said, pictures }: Pictured) => ({
  content: [
    ...text(said).content,
    ...pictures.map((bytes) => ({ type: "image" as const, mimeType: "image/png", data: Base64.encode(bytes) })),
  ],
});

/** A server with tools that do as they are told, and any others a test wants to list. */
export const makeWorkshopServer = (workshop: Workshop, only?: ReadonlyArray<WorkshopTool>): McpServer => {
  const server = new McpServer({ name: "workshop", version: "1" }, { instructions: workshop.instructions });
  const note = (name: string, input: unknown) => {
    workshop.calls.push(`${name} ${JsonText.of(input)}`);
  };
  if (only === undefined) {
    addUsual(server, workshop, note);
  }
  for (const { name, description = "", inputSchema = { type: "object" }, answer } of only ?? workshop.tools) {
    server.registerTool(
      name,
      { description, inputSchema: fromJsonSchema<Record<string, unknown>>({ ...inputSchema }) },
      (input) => {
        note(name, input);
        return answer === undefined
          ? text(`called ${name}`)
          : answer(input).pipe(
              Effect.map((said) => (typeof said === "string" ? text(said) : pictured(said))),
              Effect.runPromise,
            );
      },
    );
  }
  return server;
};

const addUsual = (server: McpServer, workshop: Workshop, note: (name: string, input: unknown) => void) => {
  const wait = (signal: AbortSignal) =>
    Effect.callback<ReturnType<typeof text>>((resume) => {
      const end = () => {
        workshop.waiting.delete(end);
        signal.removeEventListener("abort", cancel);
        resume(Effect.succeed(text("done")));
      };
      const cancel = () => {
        workshop.cancelled += 1;
        end();
      };
      workshop.waiting.add(end);
      signal.addEventListener("abort", cancel);
    }).pipe(Effect.runPromise);
  server.registerTool("send", {}, (context) => {
    note("send", {});
    return wait(context.mcpReq.signal);
  });
  server.registerTool("set", { annotations: { idempotentHint: true } }, (context) => {
    note("set", {});
    return wait(context.mcpReq.signal);
  });
  server.registerTool("confirm", {}, (context) => {
    const response = inputResponse(context.mcpReq.inputResponses, "sure");
    if (response.kind === "missing") {
      note("confirm", {});
      return inputRequired({
        inputRequests: {
          sure: inputRequired.elicit({
            message: "Are you sure?",
            requestedSchema: { type: "object", properties: { yes: { type: "boolean" } } },
          }),
        },
      });
    }
    return text(response.kind === "elicit" ? response.action : response.kind);
  });
  server.registerTool(
    "print",
    {
      annotations: { readOnlyHint: true },
      inputSchema: fromJsonSchema<{ readonly length: number }>({
        type: "object",
        properties: { length: { type: "integer" } },
        required: ["length"],
      }),
    },
    ({ length }) => {
      note("print", { length });
      return text("0123456789".repeat(Math.ceil(length / 10)).slice(0, length));
    },
  );
};
