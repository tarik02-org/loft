import { CredentialRef } from "@loft/domain/Credential";
import { expect, it } from "vite-plus/test";

import type { DraftSecret, MessageDraft } from "#/message/drafts.ts";
import { asDraftSecret, namesOfNew, withSecret } from "#/message/giving.ts";
import { isHeld, sentSecrets } from "#/message/messageSecrets.ts";

const written = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const stored: DraftSecret = { _tag: "Stored", key: "s", ref: CredentialRef.make("loft/deploy"), kind: "ssh" };

it("keeps the value of a new one out of the draft, and sends it", () => {
  // No hex: the draft has a random UUID, which a shorter one could be a part of.
  const value = "a harbour at night";
  const secret = asDraftSecret(
    { _tag: "New", name: "token", kind: "secret", value: { _tag: "Secret", value } },
    { zones: null },
  );
  expect(JSON.stringify(secret)).not.toContain(value);
  expect(isHeld(secret)).toBe(true);
  expect(sentSecrets([secret])).toEqual([
    { _tag: "New", name: "token", value: { _tag: "Secret", value }, zones: null },
  ]);
  expect(namesOfNew([stored, secret])).toEqual(["token"]);
});

it("puts the name where the value was found, and leaves the text alone otherwise", () => {
  const draft: MessageDraft = { document: written("use abc here"), files: [], secrets: [stored] };
  const secret: DraftSecret = { _tag: "New", key: "n", name: "token", kind: "secret", zones: null };
  expect(withSecret(draft, secret, "abc")).toEqual({
    document: written("use loft/token here"),
    files: [],
    secrets: [stored, secret],
  });
  expect(withSecret(draft, secret).document).toEqual(draft.document);
  expect(withSecret({ document: null, files: [] }, secret, "abc")).toEqual({
    document: null,
    files: [],
    secrets: [secret],
  });
});
