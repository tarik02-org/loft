import { intlEverywhere } from "./intlEverywhere.ts";
import { holds } from "./testing/holds.ts";

holds("intl-everywhere", intlEverywhere, {
  taken: [
    ["packages/client/src/a.ts", 'const short = new Intl.NumberFormat("en");'],
    ["packages/web/src/a.ts", 'const listed = new Intl.ListFormat("en");'],
    ["packages/server/src/a.ts", "const signs = new Intl.Segmenter();"],
    ["plugins/coding/src/server/a.ts", 'const listed = new Intl.ListFormat("en");'],
    ["packages/domain/src/a.test.ts", 'const listed = new Intl.ListFormat("en");'],
  ],
  refused: [
    ["packages/client/src/a.ts", 'const listed = new Intl.ListFormat("en");'],
    ["packages/domain/src/a.ts", "const signs = new Intl.Segmenter();"],
    ["packages/utils/src/a.ts", 'const words = () => new Intl.PluralRules("en");'],
    ["plugins/coding/src/contract/a.ts", 'const listed = new Intl.ListFormat("en");'],
    ["plugins/chat/src/client/a.ts", 'const ago = new Intl.RelativeTimeFormat("en");'],
  ],
});
