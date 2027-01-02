import * as Tool from "@loft/engine/Tool";
import type { McpTool } from "@loft/mcp/McpContent";
import { modelSchema } from "@loft/mcp/modelSchema";
import { toolSlug } from "@loft/mcp/toolSlug";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Arr from "effect/Array";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import type { Browser } from "../../Browser.ts";
import { PLUGIN } from "../../mention.ts";
import { Browsers } from "../Browsers.ts";
import { callTool, recordingOf, sessionTools } from "../session.ts";
import { Place } from "./keeping.ts";
import { BROWSER, Chosen, cut, failing, linkBrowser, makeKit } from "./kit.ts";

const JsonObject = Schema.Record(Schema.String, Schema.Json);
const isObject = Schema.is(JsonObject);
const Input = Schema.StructWithRest(Schema.Struct(Chosen), [JsonObject]);

export const makeSessionTools = Effect.fnUntraced(function* (own: ReadonlyArray<PluginTool.PluginTool>) {
  const { chosen, working, usable } = yield* makeKit();
  const browsers = yield* Browsers;
  const files = yield* ProjectFiles;
  const http = yield* HttpClient.HttpClient;
  const download = PluginTool.make({
    name: "download_recording",
    category: "write",
    rareFor: "browser recordings",
    description:
      "Saves a finished recording. The edit (default) is an MP4 once `recording` reports `edit.state` as `finished`. The raw video is an MKV.",
    input: Schema.Struct({
      ...Chosen,
      recording: Schema.NonEmptyString.annotate({ description: "The id from `recording`." }),
      kind: Schema.optionalKey(Schema.Literals(["edited", "raw"])),
      to: Place,
    }),
    run: ({ browser: wanted, recording, kind = "edited", to: { at, path } }, call) =>
      Effect.gen(function* () {
        const browser = yield* chosen(wanted);
        linkBrowser(call, browser);
        const bytes = yield* recordingOf(yield* working(browser), recording, kind);
        yield* files.put({ at, path }, ByteSource.fromBytes(bytes), call.callId);
        return `Saved the recording to ${path}`;
      }).pipe(Effect.provideService(HttpClient.HttpClient, http), failing),
  });
  const tools = [...own, download];
  const taken = new Set(["tabs", ...tools.map(({ name }) => name)]);
  const proxy = (name: string, remote: McpTool): PluginTool.PluginTool => {
    const { parameters, note, restore } = modelSchema(remote.inputSchema);
    const fields = parameters["properties"];
    const { browser: connected, ...properties } = isObject(fields) ? fields : {};
    return {
      name,
      description: [remote.description || remote.title, note].filter(Boolean).join("\n\n"),
      rareFor: "Aperture session tools",
      category: remote.hints.isDestructive ? "dangerous" : "write",
      mayRepeat: remote.hints.isReadOnly || remote.hints.isIdempotent,
      parameters: {
        ...parameters,
        properties: {
          ...properties,
          ...(connected === undefined ? {} : { sessionBrowser: connected }),
          browser: { type: "string", description: BROWSER },
        },
      },
      run: Tool.taking(Input, ({ browser: wanted, ...input }, call: PluginTool.PluginCall) =>
        Effect.gen(function* () {
          const browser = yield* chosen(wanted);
          const tab = typeof input["tab"] === "number" ? input["tab"] : undefined;
          linkBrowser(call, browser, tab);
          const routes = yield* working(browser, tab);
          // Aperture's navigate can also name a browser connected to the session.
          const { sessionBrowser, ...rest } = input;
          const output = yield* callTool(
            routes,
            remote.name,
            restore(
              connected !== undefined && sessionBrowser !== undefined ? { ...rest, browser: sessionBrowser } : input,
            ),
          );
          return { ...output, text: cut(output.text) };
        }).pipe(failing),
      ),
    };
  };
  const discover = Effect.fnUntraced(function* (browser: Browser) {
    const routes = yield* browsers.awake(browser);
    if (routes === null) {
      return undefined;
    }
    const { tools: remote } = yield* sessionTools(routes);
    const names = [...taken, ...remote.map(({ name }) => name)];
    return yield* Effect.forEach(
      remote.filter(({ name }) => !taken.has(name)),
      Effect.fnUntraced(function* (tool) {
        const slug = yield* toolSlug(PLUGIN, tool.name, names);
        return proxy(slug.slice(PLUGIN.length + 2), tool);
      }),
    );
  }, Effect.timeout("3 seconds"));
  const known = yield* Cache.makeWith(discover, {
    capacity: 200,
    timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== undefined ? "10 minutes" : 0),
  });
  const moreTools = Effect.gen(function* () {
    const all = yield* usable(yield* Caller);
    const groups = yield* Effect.forEach(
      all,
      (browser) =>
        Cache.get(known, browser).pipe(
          Effect.catchTag(["ApertureProblem", "TimeoutError"], (error) =>
            Effect.as(Effect.logDebug("Could not list browser tools", error), undefined),
          ),
        ),
      { concurrency: "unbounded" },
    );
    return Arr.dedupeWith(
      groups.flatMap((group) => group ?? []),
      (a, b) => a.name === b.name,
    );
  });
  return { tools, moreTools };
});
