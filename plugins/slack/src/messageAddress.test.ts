import { expect, it } from "vite-plus/test";

import { addressOfMessage, idOfMessage, messageAt, messageOfId } from "./messageAddress.ts";

const HARBOUR = "https://harbour.slack.com/archives";

it("knows a channel, a message and an answer in a thread by the links that Slack copies", () => {
  const [place, first] = [{ host: "harbour.slack.com", channel: "C0TIDE" }, "1789143307.754349"];
  const known = [
    [`${HARBOUR}/C0TIDE`, { ...place, ts: undefined, threadTs: undefined }],
    [`${HARBOUR}/C0TIDE/p1789143307754349`, { ...place, ts: first, threadTs: undefined }],
    [
      `${HARBOUR}/C0TIDE/p1789143400000100?thread_ts=1789143307.754349&cid=C0TIDE`,
      { ...place, ts: "1789143400.000100", threadTs: first },
    ],
  ] as const;
  for (const [address, message] of known) {
    expect(messageAt(address)).toEqual(message);
    expect(messageOfId(idOfMessage(message))).toEqual(message);
    expect(addressOfMessage(message)).toBe(address);
  }
});

it("takes nothing else for one, neither in Slack nor beside it", () => {
  for (const address of [
    "https://harbour.slack.com/files/U0MIRA/F0TIDE/table.pdf",
    "https://harbour.slack.com/archives/C0TIDE/p17891",
    "https://harbour.slack.com/archives/c0tide",
    "http://harbour.slack.com/archives/C0TIDE",
    "https://harbour.slack.com.evil.example/archives/C0TIDE",
    "https://slack.com/archives/C0TIDE",
    "C0TIDE",
  ]) {
    expect([address, messageAt(address)]).toEqual([address, undefined]);
  }
  for (const id of ["", "harbour.slack.com", "evil.example/C0TIDE", "harbour.slack.com/C0TIDE/1/2/3"]) {
    expect([id, messageOfId(id)]).toEqual([id, undefined]);
  }
});
