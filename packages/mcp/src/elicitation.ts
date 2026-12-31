import type { ElicitRequest, ElicitResult, InputRequest } from "@modelcontextprotocol/client";
import { readForm } from "@loft/domain/formFields";
import type { Answer, VisitAsk } from "@loft/domain/Request";
import * as Schema from "effect/Schema";

import type { McpAsk } from "./McpConnection.ts";
import { McpProtocolBroken } from "./McpError.ts";
import { Carried } from "./sdk.ts";
import { cleanLine, cleanText, pageUrl } from "./untrusted.ts";

/** Between what MCP servers ask and Loft's `Ask` and `Answer`. */

const broken = (detail: string) => new Carried({ error: new McpProtocolBroken({ reason: "Invalid", detail }) });

/** `from` is what the person calls the server: its own word for itself could name another. */
export const visitOf = (
  from: string,
  { message, url: page }: { readonly message: string; readonly url: string },
): typeof VisitAsk.Type => {
  const url = pageUrl(page);
  if (url === null) {
    throw broken("the page to visit is not a web page");
  }
  return { _tag: "Visit", from, message: cleanText(message), url };
};

export const askOf = (from: string, params: ElicitRequest["params"]): McpAsk => {
  if ("requestedSchema" in params) {
    const { fields, unknown } = readForm(params.requestedSchema, { line: cleanLine, text: cleanText });
    if (unknown.length > 0) {
      throw broken(`no form can ask for ${cleanLine(unknown.join(", "))}`);
    }
    if (fields.some(({ name }) => name === "")) {
      throw broken("a field of a form has no name");
    }
    return { _tag: "Form", from, message: cleanText(params.message), fields };
  }
  return visitOf(from, params);
};

/** A server may only ask what the client said it can answer. */
export const askOfInput = (from: string, request: InputRequest): McpAsk => {
  if (request.method !== "elicitation/create") {
    throw broken(`it asks for ${cleanLine(request.method)}, which was not offered`);
  }
  return askOf(from, request.params);
};

const isFieldValue = Schema.is(
  Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.mutable(Schema.Array(Schema.String))]),
);

/** An answer of another kind than the question tells the server that nobody chose. */
export const elicitResultOf = (ask: McpAsk, answer: Answer): ElicitResult => {
  if (answer._tag === "Declined") {
    return { action: "decline" };
  }
  if (answer._tag === "Visited" && ask._tag === "Visit") {
    return { action: "accept" };
  }
  if (answer._tag === "Filled" && ask._tag === "Form") {
    // `null` is a field that was left empty, which MCP says by leaving it out.
    const content = Object.fromEntries(
      ask.fields.flatMap(({ name }) => {
        const value = answer.values[name];
        return isFieldValue(value) ? [[name, value]] : [];
      }),
    );
    return { action: "accept", content };
  }
  return { action: "cancel" };
};
