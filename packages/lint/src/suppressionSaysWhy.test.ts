import { suppressionSaysWhy } from "./suppressionSaysWhy.ts";
import { holds } from "./testing/holds.ts";

const FILE = "packages/server/src/a.ts";

holds("suppression-says-why", suppressionSaysWhy, {
  taken: [
    [FILE, "// oxlint-disable-next-line no-control-regex -- it is what this looks for\nconst a = 1;"],
    [FILE, "/* oxlint-disable effecttsgo/process-env -- it makes the environment */\nconst a = 1;"],
    [FILE, "// @ts-expect-error a plugin of another version says it so\nconst a = 1;"],
    [FILE, "// What `oxlint-disable` does is told in the document.\nconst a = 1;"],
  ],
  refused: [
    [FILE, "// oxlint-disable-next-line no-control-regex\nconst a = 1;"],
    [FILE, "/* oxlint-disable */\nconst a = 1;"],
    [FILE, "// oxlint-disable-line -- it is fine\nconst a = 1;"],
    [FILE, "// eslint-disable-next-line no-control-regex -- it is what this looks for\nconst a = 1;"],
    [FILE, "// @ts-expect-error\nconst a = 1;"],
    [FILE, "// @ts-ignore it is fine\nconst a = 1;"],
  ],
});
