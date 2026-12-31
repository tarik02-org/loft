import type { ChatPerson } from "@loft/plugin-chat/contract/Chat";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

import { readMessage } from "./showing.ts";
import type { Written } from "./showing.ts";

const anna: ChatPerson = { known: { service: "slack", place: "T0AC", id: "U0ANNA", name: "Anna K" }, kind: "member" };
const read = (written: Partial<Written>, askedChannels: Array<string> = []) =>
  Effect.runSync(
    readMessage(
      { text: "", isOfPerson: false, ...written },
      {
        self: "U0LOFT",
        who: (id) => (id === "U0ANNA" ? Effect.succeed(anna) : Effect.fail("nobody")),
        channel: (id) => {
          askedChannels.push(id);
          return id === "C0QA" ? Effect.succeed("qa-loft-test") : Effect.fail("no_channel");
        },
      },
    ),
  );
const plain = (text: string) => ({ type: "plain_text", text });
const mrkdwn = (text: string) => ({ type: "mrkdwn", text });
const section = (...elements: ReadonlyArray<unknown>) => ({ type: "rich_text_section", elements });

it("reads an alert that has all but its title in blocks", () => {
  const blocks = [
    { type: "header", text: plain("CPU above 90 %") },
    {
      type: "section",
      text: mrkdwn("*web-1* is at 97 % since &lt;5 min&gt;. <@U0ANNA> is on call."),
      fields: [mrkdwn("*Severity:*\nCritical"), mrkdwn("*Region:* eu-1")],
      accessory: { type: "image", image_url: "https://graphs.example/cpu.png", alt_text: "CPU of web-1" },
    },
    { type: "divider" },
    { type: "context", elements: [mrkdwn("Rule: <https://alerts.example/r/7|High CPU>"), plain("eu-1")] },
    {
      type: "actions",
      elements: [
        { type: "button", text: plain("View alert"), url: "https://alerts.example/a/1", action_id: "a" },
        { type: "button", text: plain("Silence"), value: "1", action_id: "b" },
      ],
    },
  ];
  expect(read({ text: "CPU above 90 %", blocks })).toBe(
    [
      "## CPU above 90 %",
      "**web-1** is at 97 % since <5 min>. @Anna K is on call.",
      "- **Severity:**\n  Critical\n- **Region:** eu-1",
      "Image: [CPU of web-1](https://graphs.example/cpu.png)",
      "Rule: [High CPU](https://alerts.example/r/7) · eu-1",
      "[View alert](https://alerts.example/a/1) · Button: Silence",
    ].join("\n\n"),
  );
});

it("reads the older attachments, with their title, fields and link", () => {
  const attachment = {
    color: "danger",
    fallback: "[FIRING:1] Disk full",
    pretext: "New alert",
    title: "[FIRING:1] Disk full",
    title_link: "https://grafana.example/alerting/7",
    text: "*db-1* has 2 % left",
    fields: [{ title: "Team", value: "Storage", short: true }],
    image_url: "https://grafana.example/disk.png",
    footer: "Grafana v11",
    mrkdwn_in: ["text"],
  };
  expect(read({ attachments: [attachment] })).toBe(
    [
      "New alert",
      "**[\\[FIRING:1\\] Disk full](https://grafana.example/alerting/7)**",
      "**db-1** has 2 % left",
      "- **Team:** Storage",
      "Image: [without words](https://grafana.example/disk.png)",
      "Grafana v11",
    ].join("\n\n"),
  );
  expect(read({ attachments: [{ fallback: "The build is done" }] })).toBe("The build is done");
});

it("reads rich text and tables, with people by their names", () => {
  const blocks = [
    {
      type: "rich_text",
      elements: [
        section(
          { type: "text", text: "Deploy", style: { bold: true } },
          { type: "text", text: " by " },
          {
            type: "user",
            user_id: "U0ANNA",
          },
        ),
        {
          type: "rich_text_list",
          style: "bullet",
          elements: [section({ type: "link", url: "https://ci.example/9", text: "run 9" })],
        },
      ],
    },
    {
      type: "table",
      rows: [
        [
          { type: "raw_text", text: "Host" },
          { type: "raw_text", text: "Load" },
        ],
        [
          { type: "rich_text", elements: [section({ type: "text", text: "a|b" })] },
          { type: "raw_number", value: 1250, text: "1,250" },
        ],
      ],
    },
  ];
  expect(read({ blocks })).toBe(
    "**Deploy** by @Anna K\n- [run 9](https://ci.example/9)\n\n| Host | Load |\n| --- | --- |\n| a\\|b | 1,250 |",
  );
});

it("says nothing twice, and nothing less than there is", () => {
  const text = ":tada: *Released* 1.2 for <@U0ANNA>\nSee <https://a.example|the notes>";
  const rich = {
    type: "rich_text",
    elements: [
      section(
        { type: "emoji", name: "tada", unicode: "1f389" },
        { type: "text", text: " " },
        { type: "text", text: "Released", style: { bold: true } },
        { type: "text", text: " 1.2 for " },
        { type: "user", user_id: "U0ANNA" },
        { type: "text", text: "\nSee " },
        { type: "link", url: "https://a.example", text: "the notes" },
      ),
    ],
  };
  const asWritten = ":tada: **Released** 1.2 for @Anna K\nSee [the notes](https://a.example)";
  expect(read({ text, blocks: [rich] })).toBe(asWritten);
  expect(read({ text, attachments: [{ fallback: "Released 1.2", text: "Released 1.2" }] })).toBe(asWritten);
  expect(read({ text: "Ask the crew", blocks: [{ type: "header", text: plain("Mast bent") }] })).toBe(
    "Ask the crew\n\n## Mast bent",
  );
});

it("says that there is something it cannot read, and fails at nothing", () => {
  const video = { type: "video", title: plain("Tides"), video_url: "https://v.example" };
  expect(read({ text: "Look", blocks: [{ type: "section", text: mrkdwn("Look") }, video, { type: "x y" }] })).toBe(
    "Look\n\n(There is more in this message, which Loft cannot read: video, unknown.)",
  );
  const odd = [null, 7, "x", { type: "section", text: 7, fields: "none" }, { type: "table", rows: [null, [null]] }];
  for (const blocks of [odd, "none", { type: "header" }]) {
    expect(read({ text: "Still here", blocks, attachments: odd })).toContain("Still here");
  }
  const button = { type: "button", text: plain("Open"), url: "javascript:alert(1)" };
  expect(read({ blocks: [{ type: "actions", elements: [button] }] })).toBe("Open");
});

it("leaves what a person writes as it is", () => {
  const more = { blocks: [{ type: "video" }], attachments: [{ title: "Tides", title_link: "https://tides.example" }] };
  expect(read({ text: "See https://tides.example", isOfPerson: true, ...more })).toBe("See https://tides.example");
});

it("resolves channel elements in rich_text blocks and falls back to the ID when unknown", () => {
  const rich = {
    type: "rich_text",
    elements: [
      section(
        { type: "text", text: "Check " },
        { type: "channel", channel_id: "C0QA" },
        { type: "text", text: " and " },
        { type: "channel", channel_id: "C0GONE" },
      ),
    ],
  };
  expect(read({ blocks: [rich] })).toBe("Check #qa-loft-test and #C0GONE");
});

it("does not look up a channel when a person's message text already carries a label", () => {
  const askedChannels: Array<string> = [];
  const rich = {
    type: "rich_text",
    elements: [section({ type: "text", text: "See " }, { type: "channel", channel_id: "C0TIDE" })],
  };
  expect(read({ text: "See <#C0TIDE|tides>", blocks: [rich], isOfPerson: true }, askedChannels)).toBe("See #tides");
  expect(askedChannels).toEqual([]);
});
