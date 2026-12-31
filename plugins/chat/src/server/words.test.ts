import type { Ask } from "@loft/domain/Request";
import { RequestId } from "@loft/domain/Request";
import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import type { KeyUse } from "@loft/domain/KeyUse";
import { wordsOfApproval } from "@loft/domain/keyWords";
import type { Descriptor } from "effect/chat/ChatAdapter";
import { linkButton } from "effect/chat/ChatUi";
import * as Duration from "effect/Duration";
import { expect, it } from "vite-plus/test";

import { asItIs } from "./asItIs.ts";
import { actionsOf, answerOf, offersOf, shownOf } from "./words.ts";

const SERVICE: Descriptor = {
  platform: "quay",
  capabilities: new Set(["buttons"]),
  measure: (text) => text.length,
  limits: { messageLength: 4000, filesPerMessage: 1, uploadBytes: 1, minWriteInterval: Duration.zero },
};
const REQUEST = RequestId.make("request");
const LINK = linkButton({ label: "Open in Loft", url: "https://loft.example" });
type Approval = Extract<Ask, { readonly _tag: "Approval" }>;
const shown = (ask: Approval) => shownOf(ask, { title: "Tides", about: wordsOfApproval(ask, [], asItIs) }, SERVICE);

const THINGS = [{ _tag: "Tool", tool: "kettle/boil" }] as const;
const asked = (isAlways = false) => ({ by: [], lines: [], steps: isAlways ? [] : [THINGS] });
const FINGERPRINT = "SHA256:1zEpTsmIJ4bQ7gVYFzQ0mYw8yVfC9b0hZbB4lq3nKxs";
const signingIn = (host: string | null) => {
  const ref = CredentialRef.make("loft/deploy");
  const use: KeyUse = { _tag: "SignIn", user: "git", host, hostKey: FINGERPRINT, via: [] };
  const ask: Approval = {
    _tag: "Approval",
    action: { kind: "credential.use", target: "loft/deploy:git", detail: "ssh git@github.com # `trust me`" },
    key: { ref, use, at: "nimbus" },
    asked: asked(),
  };
  return { ask, text: shown(ask).text };
};
const labels = (ask: Ask, hasAlways: boolean) =>
  offersOf(ask, hasAlways ? HARBOUR : undefined).map(({ label }) => label);
const HARBOUR = ProjectId.make("harbour");
const ALWAYS = "Always in this project";

it("shows a host that Loft does not know by its fingerprint, before the command that calls it something", () => {
  const { text } = signingIn(null);
  expect(text).toContain("Allow the agent to sign in to an unknown host as `git` with `loft/deploy`?");
  expect(text).toContain("Compare its key before you allow this.");
  expect(text.indexOf(FINGERPRINT)).toBeGreaterThan(-1);
  expect(text.indexOf(FINGERPRINT)).toBeLessThan(text.indexOf("ssh git@github.com"));
  expect(text).toContain("At: `nimbus`");
  expect(text).not.toContain("In the agent’s words");
});

it("names the folders that work begins in as they are, whatever signs they have", () => {
  const home = "/home/mira";
  const ask: Approval = {
    _tag: "Approval",
    action: { kind: "environment.attach", target: "nimbus", detail: "" },
    about: "Starts in ~/notes/_drafts_",
    folders: {
      environmentId: EnvironmentId.make("nimbus"),
      home,
      folders: [{ path: `${home}/notes/_drafts_` }, { path: "/srv/*old*", isMade: true }],
    },
  };
  expect(shown(ask).text).toContain("\n\nStarts in `~/notes/_drafts_`; also `/srv/*old*`, which it creates");
});

it("calls a host by its name where Loft knows it", () => {
  const { text } = signingIn("github.com");
  expect(text).toContain("Allow the agent to sign in to `github.com` as `git` with `loft/deploy`?");
  expect(text).not.toContain(FINGERPRINT);
});

it("offers “Always” where nothing always asks, as the app does: not for a host that nobody knows, nor for what stays anyway", () => {
  const action = { kind: "tool.call", target: "kettle/boil", detail: "" } as const;
  const tool: Ask = { _tag: "Approval", action, asked: asked() };
  const strict: Ask = { _tag: "Approval", action, asked: asked(true) };
  const taking: Ask = { ...tool, action: { kind: "equipment.take", target: "mcp/grafana", detail: "" } };
  expect(labels(tool, true)).toContain(ALWAYS);
  expect(labels(strict, true)).not.toContain(ALWAYS);
  expect(labels(tool, false)).not.toContain(ALWAYS);
  expect(labels(taking, true)).not.toContain(ALWAYS);
  expect(labels(signingIn("github.com").ask, true)).toContain(ALWAYS);
  expect(labels(signingIn(null).ask, true)).not.toContain(ALWAYS);
});

/** What a person can do there, and what each of these buttons then says. */
const offered = (ask: Approval) => {
  const { text, isWhole } = shown(ask);
  const offering = { always: HARBOUR, isWhole };
  return {
    text,
    buttons: actionsOf(ask, REQUEST, { ...offering, link: LINK }, SERVICE).map((action) =>
      "label" in action ? action.label : action._tag,
    ),
    pressed: [0, 1, 2].map((index) => answerOf(ask, `chat-answer-${index}`, offering)?._tag),
  };
};

const calling = (detail: string, target = "kettle/boil"): Approval => ({
  _tag: "Approval",
  action: { kind: "tool.call", target, detail },
  asked: asked(),
});

it("has nobody allow what they do not see there as a whole", () => {
  const fitting = offered(calling(`${"a".repeat(2500)} the end`));
  expect(fitting.text).toContain("a the end");
  expect(fitting.buttons).toEqual(["Allow once", "Decline", ALWAYS]);

  const cut = offered(calling("a".repeat(9000)));
  expect(cut.text).toContain("[7500 more characters]");
  expect(cut.text).toContain("you can only allow it in Loft");
  expect(cut.buttons).toEqual(["Decline", "Open in Loft"]);
  // Also not by a button that a message had before.
  expect(cut.pressed).toEqual([undefined, "Declined", undefined]);

  const named = offered(calling("", "k".repeat(9000)));
  expect(named.text.length).toBeLessThan(200);
  expect(named.buttons).toEqual(["Decline", "Open in Loft"]);
});

it("says what an account is made with, and of its password only that it is new", () => {
  const { text } = shown({
    _tag: "Approval",
    action: { kind: "tool.call", target: "tide.example", detail: "To order" },
    signUp: {
      username: "mira@tide.example",
      length: 24,
      keptAs: CredentialRef.make("loft/tide"),
    },
  });
  for (const line of ["User name: `mira@tide.example`", "Password: new, 24 characters", "Saved as: `loft/tide`"]) {
    expect(text.split("\n\n")).toContain(line);
  }
});

it("has pictures allowed only where the person can look at them", () => {
  const action = { kind: "tool.call", target: "pulls/comment", detail: "{}" } as const;
  const ask: Approval = {
    _tag: "Approval",
    action,
    about: "1 picture for acme/app#1: light.png (9 B)",
    pictures: [{ name: "light.png", mark: "a", file: null }],
    asked: asked(),
  };
  expect(shown(ask)).toMatchObject({ isWhole: false, text: expect.stringContaining("light.png") });
  const { pictures: _pictures, ...without } = ask;
  expect(shown(without).isWhole).toBe(true);
});

it("shows what a question goes by, and not from which thread that is", () => {
  const along = {
    citations: [{ id: "t/1/text/0-9", words: "Not *now*", who: "person", at: 1, thread: "Payroll" }],
  } as const;
  const question = { name: "When", question: "When then?", choices: [], several: false, along };
  const { text } = shownOf(
    { _tag: "Questions", questions: [question], isAwaited: true },
    { title: "Tides", about: undefined },
    SERVICE,
  );
  expect(text).toContain("You: `Not *now*`\n> When then?");
  expect(text).not.toContain("Payroll");
});
