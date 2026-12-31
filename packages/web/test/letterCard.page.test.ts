import { allHere, calls, openApp, user } from "./app.ts";

import type { Ask } from "@loft/domain/Request";
import { expect, it } from "vite-plus/test";

const app = await openApp(["tides", "harbour"]);

const ASK: Ask = {
  _tag: "Approval",
  action: { kind: "tool.call", target: "slack/send", detail: "We deploy **after six**" },
  letter: {
    service: "Slack",
    to: "#tide-worker",
    within: "Harbour",
    as: "Mira K",
    answers: { by: "Anna", text: "When do we deploy?" },
  },
};
const asks = async (name: string) => {
  app.say(name, "running", [user("Tell Anna"), calls("call", "slack__send", {})]);
  app.ask(name, "call", ASK);
  await app.open(name);
};
const answersTo = (name: string) =>
  app.server
    .asked("requests.answer")
    .filter(({ requestId }) => requestId.startsWith(`${name} `))
    .map(({ answer }) => answer);
const bold = () => allHere("main form strong").map(({ textContent }) => textContent);

it("shows what is sent as the person as it will stand there, and sends it as it is", async () => {
  await asks("tides");
  await app.sees("Send this as you in Slack?");
  await app.sees("#tide-worker");
  await app.sees("Anna: When do we deploy?");
  await app.until("the message", () => bold().includes("after six"));
  await app.press("Send");
  await app.until("the answer", () => answersTo("tides").length === 1);
  expect(answersTo("tides")).toEqual([{ _tag: "Approved" }]);
});

it("sends what the person makes of it, and not what they thought better of", async () => {
  await asks("harbour");
  await app.press("Edit");
  await app.fill("Message", "Never");
  await app.press("Undo changes");
  await app.until("the message", () => bold().includes("after six"));
  await app.press("Edit");
  await app.fill("Message", "At seven");
  await app.press("Send");
  await app.until("the answer", () => answersTo("harbour").length === 1);
  expect(answersTo("harbour")).toEqual([{ _tag: "Approved", letter: "At seven" }]);
});
