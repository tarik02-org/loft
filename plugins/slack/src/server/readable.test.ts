import type { ChatPerson } from "@loft/plugin-chat/contract/Chat";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

import { readerOf } from "./readable.ts";

const anna: ChatPerson = { known: { service: "slack", place: "T0AC", id: "U0ANNA", name: "Anna K" }, kind: "member" };
const read = (text: string, asked: Array<string> = []) =>
  Effect.runSync(
    Effect.map(
      readerOf(text, {
        self: "U0LOFT",
        who: (id) => (id === "U0ANNA" ? Effect.succeed(anna) : Effect.fail("nobody")),
        channel: (id) => {
          asked.push(id);
          return id === "C0D0X767FGF" ? Effect.succeed("qa-loft-test") : Effect.fail("no_channel");
        },
      }),
      ({ own }) => own(text),
    ),
  );

it("leaves out that the bot was called, and calls people by their names", () => {
  expect(read("<@U0LOFT> ask <@U0ANNA> about it")).toBe("ask @Anna K about it");
  expect(read("Is it done, <@U0LOFT>?")).toBe("Is it done, ?");
  expect(read("<@U0GONE> and <@U0OLD|robin>")).toBe("@U0GONE and @robin");
});

it("undoes what Slack writes as signs of its own", () => {
  expect(read("a &lt; b &amp;&amp; c &gt; d, &amp;lt; stays")).toBe("a < b && c > d, &lt; stays");
  expect(read("See <https://a.example/x?a=1&amp;b=2|the page> or <https://b.example>")).toBe(
    "See [the page](https://a.example/x?a=1&b=2) or https://b.example",
  );
  expect(read("In <#C0TIDE|tides>, <!here> and <!subteam^S0AC|@crew>")).toBe("In #tides, @here and @crew");
  expect(read("*bold* and ~gone~, 2 * 3 * 4, a_b")).toBe("**bold** and ~~gone~~, 2 * 3 * 4, a_b");
});

it("leaves code as it is, but for what Slack has to write so", () => {
  expect(read("`a *b* &lt;c&gt;` and *d*")).toBe("`a *b* <c>` and **d**");
  expect(read("```\nif (a  &lt;  b) { *p = ~q~; }\n```")).toBe("```\nif (a  <  b) { *p = ~q~; }\n```");
});

it("resolves channel mentions without a label, keeps explicit labels, and falls back on lookup failure", () => {
  const asked: Array<string> = [];
  expect(read("See <#C0TIDE|tides>, <#C0D0X767FGF|>, <#C0D0X767FGF> and <#C0GONE|>", asked)).toBe(
    "See #tides, #qa-loft-test, #qa-loft-test and #C0GONE",
  );
  // Explicit labels are not looked up, and duplicate channel IDs are only asked once.
  expect(asked).toEqual(["C0D0X767FGF", "C0GONE"]);
});
