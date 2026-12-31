import { expect, it } from "vite-plus/test";

import { sharedIn } from "./sharing.ts";

const URL = "https://acme.slack.com/archives/C0PIER/p1789143307754349?thread_ts=1789142668.120629&cid=C0PIER";
/** As Slack sends one, but for the names: https://github.com/slackapi/slack-skills-plugin/issues/149 */
const share = {
  fallback: "[September 11th, 2026 9:15 AM] anna: The crane is &lt;stuck&gt;",
  text: "The crane is &lt;stuck&gt;",
  ts: "1789143307.754349",
  author_id: "U0ANNA",
  author_name: "Anna K",
  channel_id: "C0PIER",
  is_share: true,
  is_msg_unfurl: true,
  from_url: URL,
  footer: "Slack Conversation",
};
const within = (...attachments: ReadonlyArray<unknown>) => sharedIn({ text: "", attachments });

it("reads what is known of a message that somebody shares, with its files", () => {
  const file = { id: "F0", name: "crane.jpg", mimetype: "image/jpeg", size: 12, mode: "hosted" };
  expect(within({ ...share, channel_name: "pier", files: [file, { name: "of nobody" }] })).toEqual({
    written: expect.objectContaining({ text: "The crane is &lt;stuck&gt;" }),
    authorId: "U0ANNA",
    authorName: "Anna K",
    channel: "pier",
    url: URL,
    at: 1_789_143_307_754,
    files: [{ id: "F0", name: "crane.jpg", contentType: "image/jpeg", size: 12 }],
  });
});

it("takes what there is where fields are missing, or are not what one would think", () => {
  expect(within({ is_share: true })).toMatchObject({
    written: { text: "" },
    files: [],
    at: undefined,
    authorId: undefined,
  });
  const odd = { is_share: true, text: 7, fallback: "Stuck", ts: "soon", author_id: null, files: "none" };
  expect(within({ ...odd, from_url: "javascript:alert(1)" })).toMatchObject({
    written: { text: "", attachments: [{ fallback: "Stuck" }] },
    files: [],
    url: undefined,
  });
  expect(within({ is_share: true, bot_id: "B0ELSE", ts: 1_789_143_307 })).toMatchObject({
    authorId: "B0ELSE",
    at: 1_789_143_307_000,
  });
});

it("takes a link that Slack unfolds for no shared message", () => {
  const { is_share: _is, ...unfolded } = share;
  expect(within(unfolded)).toBeUndefined();
  expect(within({ title: "The tides", title_link: "https://tides.example" }, "nothing")).toBeUndefined();
  for (const raw of [{ text: "Hi" }, { attachments: null }, null, "x"]) {
    expect(sharedIn(raw)).toBeUndefined();
  }
});
