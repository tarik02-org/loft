import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { Threads } from "@loft/plugin/server/Threads";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { SHOWN, isPage } from "../Craft.ts";
import { COLORS } from "../colors.ts";
import { Crafts } from "./Crafts.ts";

const INSTRUCTIONS = `A craft is a page of HTML that the person sees in a tab beside the conversation. Make one where a text is the wrong form: a comparison, a chart, a report, sketches side by side. An answer that reads well as text stays text. Write it as a file of the project and show it with \`crafts__show\`; the tab follows the file, and showing it again keeps a version.
Nothing loads from outside, neither libraries nor fonts. Put all into the file, or into files in its folder that it names: pictures, styles, scripts without \`import\`. It is seen in light and dark, so take colors and fonts from variables that are always there, such as \`--background\`, \`--foreground\`, \`--card\`, \`--border\`, \`--primary\`, \`--success\` and \`--font-sans\`.`;

export const tools = Tools.addMade(
  Effect.gen(function* () {
    const crafts = yield* Crafts;
    const files = yield* ProjectFiles;
    const threads = yield* Threads;
    return {
      instructions: INSTRUCTIONS,
      tools: [
        PluginTool.make({
          name: "show",
          category: "write",
          description: "Show the person a file of HTML as a page, or its new state.",
          input: Schema.Struct({
            at: Schema.optionalKey(Schema.String),
            path: Schema.NonEmptyString,
            title: Schema.NonEmptyString,
          }),
          // The same page is the same version, which a thread has once.
          mayRepeat: true,
          run: Effect.fnUntraced(function* ({ at, path, title }, { callId }) {
            if (!isPage(path)) {
              return yield* Tool.failed("Only a file that ends with .html can be shown");
            }
            const { threadId, projectId } = yield* Caller;
            const file = yield* files.named({ at, path }, callId);
            const { page, missing, outside, unknown } = yield* Effect.catchTag(
              crafts.now(projectId, file),
              "NoPage",
              Tool.toFailure,
            );
            const version = yield* crafts.keep(projectId, file, title, page);
            yield* threads.add(threadId, [{ key: `${path}:${version}`, item: SHOWN.make({ file, title, version }) }], {
              wakes: false,
              remember: Effect.void,
            });
            return [
              `Shown as version ${version}.`,
              ...(missing.length === 0 ? [] : [`Not found in its folder: ${missing.join(", ")}.`]),
              ...(outside.length === 0 ? [] : [`Not loaded, as it is from outside: ${outside.join(", ")}.`]),
              ...(unknown.length === 0 ? [] : [`Not defined: ${unknown.join(", ")}. Loft has ${COLORS.join(", ")}.`]),
            ].join(" ");
          }, Effect.scoped),
        }),
      ],
    };
  }),
);
