import { CredentialRef } from "@loft/domain/Credential";
import { evidentSecretIn } from "@loft/domain/evidentSecret";
import { expect, it } from "vite-plus/test";

import type { DraftSecret } from "#/message/drafts.ts";
import { forgetValues, holdValue, isHeld, sentSecrets, shownSecret } from "#/message/messageSecrets.ts";
import { pastedSecret, withoutSecret } from "#/message/pastedSecret.ts";

const TOKEN = `ghp_${"a1B2".repeat(9)}`;

const entered: DraftSecret = { _tag: "New", key: "k", name: "token", kind: "secret", zones: null };
const stored: DraftSecret = { _tag: "Stored", key: "s", ref: CredentialRef.make("loft/deploy"), kind: "ssh" };

it("sends what was entered, and has it no more once it is sent", () => {
  expect(isHeld(entered)).toBe(false);
  holdValue("k", { _tag: "Secret", value: TOKEN });
  expect(isHeld(entered)).toBe(true);
  expect(sentSecrets([stored, entered])).toEqual([
    { _tag: "Stored", ref: "loft/deploy" },
    { _tag: "New", name: "token", value: { _tag: "Secret", value: TOKEN }, zones: null },
  ]);
  forgetValues([entered]);
  expect(isHeld(entered)).toBe(false);
});

it("shows only names", () => {
  expect([stored, entered].map(shownSecret)).toEqual([
    { ref: "loft/deploy", kind: "ssh" },
    { ref: "loft/token", kind: "secret" },
  ]);
});

const written = (text: string) => ({
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Hello" }] },
    { type: "paragraph", content: [{ type: "text", text, marks: [{ type: "bold" }] }] },
  ],
});

it("finds a secret in what somebody wrote, and puts its name there", () => {
  const document = written(`use ${TOKEN}, and ${TOKEN}.`);
  expect(pastedSecret(document)).toEqual({ what: "a token of GitHub", value: TOKEN });
  expect(withoutSecret(document, TOKEN, "loft/token")).toEqual(written("use loft/token, and loft/token."));
  expect(pastedSecret(written("use the token"))).toBeUndefined();
  expect(pastedSecret(null)).toBeUndefined();
});

it("takes out only what is a secret as a whole", () => {
  expect(evidentSecretIn("-----BEGIN PRIVATE KEY-----")).toBeUndefined();
  expect(evidentSecretIn("postgres://me:hunter2@db/x")).toBeUndefined();
});
