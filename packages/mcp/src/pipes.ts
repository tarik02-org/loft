import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/client";
import type { JSONRPCMessage, Transport } from "@modelcontextprotocol/client";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import { McpProtocolBroken, McpUnreachable } from "./McpError.ts";
import type { McpError } from "./McpError.ts";
import { Carried } from "./sdk.ts";

/** A program that speaks MCP over its input and output, wherever it runs. */
export interface McpProgram {
  readonly write: (bytes: Uint8Array) => Effect.Effect<void>;
  /** Why there is nothing more to come of it, in words that go on after "It cannot be reached:". */
  readonly ended: Effect.Effect<string>;
}
/** Starts one, which goes on until the scope closes. */
export type StartMcpProgram = (output: (bytes: Uint8Array) => void) => Effect.Effect<McpProgram, McpError, Scope.Scope>;

type Id = string | number;
const idOf = (message: JSONRPCMessage): Id | undefined => ("id" in message ? message.id : undefined);

/** Each message is a line. What is no message is passed over, as programs print more than they should. */
export class PipeTransport implements Transport {
  /** By these two the SDK takes it for a program: an older one may not answer what newer ones are asked first. */
  readonly stderr = null;
  readonly pid = null;

  onmessage?: Transport["onmessage"];
  onerror?: Transport["onerror"];
  onclose?: Transport["onclose"];

  readonly #messages: ReadBuffer;
  readonly #most: number;
  readonly #write: (text: string) => Promise<void>;
  readonly #waiting = new Set<Id>();
  #isStarted = false;
  #end: McpError | undefined;

  constructor({ maxBytes, write }: { readonly maxBytes: number; readonly write: (text: string) => Promise<void> }) {
    this.#messages = new ReadBuffer({ maxBufferSize: maxBytes });
    this.#most = maxBytes;
    this.#write = write;
  }

  start(): Promise<void> {
    this.#isStarted = true;
    this.#read();
    return Promise.resolve();
  }

  send(message: JSONRPCMessage): Promise<void> {
    if (this.#end !== undefined) {
      return Promise.reject(new Carried({ error: this.#end }));
    }
    const id = "method" in message ? idOf(message) : undefined;
    if (id !== undefined) {
      this.#waiting.add(id);
    }
    return this.#write(serializeMessage(message));
  }

  close(): Promise<void> {
    this.end("the connection is closed");
    this.onclose?.();
    return Promise.resolve();
  }

  take(bytes: Uint8Array): void {
    if (this.#end !== undefined) {
      return;
    }
    try {
      this.#messages.append(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    } catch {
      this.#over(new McpProtocolBroken({ reason: "TooLarge", detail: `an answer is over ${this.#most} bytes` }));
      return;
    }
    this.#read();
  }

  /**
   * Whoever waits for an answer hears why there is none. What is asked from then on has not been taken by anybody, which
   * the SDK would not say of a connection that it knows to be closed.
   */
  end(detail: string): void {
    this.#over(
      new McpUnreachable({ reason: { _tag: "Closed" }, detail }),
      new McpUnreachable({ reason: { _tag: "Ended" }, detail }),
    );
  }

  #over(why: McpError, later = why): void {
    if (this.#end !== undefined) {
      return;
    }
    this.#end = later;
    const data = new Carried({ error: why });
    for (const id of this.#waiting) {
      this.onmessage?.({ jsonrpc: "2.0", id, error: { code: 0, message: data.message, data } });
    }
    this.#waiting.clear();
  }

  #read(): void {
    while (this.#isStarted) {
      try {
        const message = this.#messages.readMessage();
        if (message === null) {
          return;
        }
        const id = "method" in message ? undefined : idOf(message);
        if (id !== undefined) {
          this.#waiting.delete(id);
        }
        this.onmessage?.(message);
      } catch (error) {
        this.onerror?.(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }
}
