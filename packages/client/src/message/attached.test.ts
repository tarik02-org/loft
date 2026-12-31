import { AttachmentId } from "@loft/domain/Attachment";
import { documentOf } from "@loft/domain/documentOf";
import { renderMention } from "@loft/domain/Mention";
import { toMarkdown } from "@loft/domain/toMarkdown";
import { expect, it } from "vite-plus/test";

import { attachedIn, followed, namesOf } from "#/message/attached.ts";
import type { Thing } from "#/message/attached.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { messageOf } from "#/message/messageDraft.ts";

const file = (id: string, key?: string) => ({
  id: AttachmentId.make(id),
  name: `${id}.png`,
  mimeType: "image/png",
  size: 1,
  ...(key === undefined ? {} : { key }),
});
const at = (kind: "attachment" | "capture", id: string, label = id) => renderMention({ kind, id, label });
const shop = { id: "shop", title: "Shop", source: null, url: null, text: "seen", files: [file("shot")] };
const saying = (text: string, more: Partial<MessageDraft> = {}): MessageDraft => ({
  document: text === "" ? null : documentOf(text),
  files: [file("good", "k1"), file("bad")],
  captures: [shop],
  ...more,
});
const changed = (before: MessageDraft, after: MessageDraft, known: ReadonlyMap<string, Thing> = new Map()) =>
  followed(after, { before: attachedIn(before), now: attachedIn(after) }, known);
const edited = (before: MessageDraft, text: string, known?: ReadonlyMap<string, Thing>) =>
  changed(before, { ...before, document: text === "" ? null : documentOf(text) }, known);
const things = ({ files, captures = [] }: MessageDraft) => [...files, ...captures].map(({ id }) => id);

it("lets go of a file and a capture with the last mention of them, and has them back where they were with it", () => {
  const [good, page] = [at("attachment", "k1"), at("capture", "shop")];
  const before = saying(`Not ${good}, as on ${page}, but ${good}`);
  const once = edited(before, `Not ${good}, as on ${page}, but`);
  expect(things(once.draft)).toEqual(["good", "bad", "shop"]);
  const none = edited(once.draft, "Not , as on , but");
  expect(things(none.draft)).toEqual(["bad"]);
  const known = new Map(none.gone.flatMap((thing) => namesOf(thing).map((name) => [name, thing] as const)));
  const undone = edited(none.draft, `Not ${good}, as on ${page}, but`, known);
  expect(undone.draft).toEqual(once.draft);
  expect(undone.missing).toEqual([]);
});

it("keeps what was never spoken of, whatever is written", () => {
  expect(things(edited(saying("Look"), "").draft)).toEqual(["good", "bad", "shop"]);
});

const cite = (comment: string) => ({ citations: [{ key: "c", id: "t/4/text/0-9", label: "it", comment }] });
it("goes by what is said of a citation too", () => {
  const before = saying("", cite(`as ${at("attachment", "bad")}`));
  expect(things(changed(before, { ...before, ...cite("as") }).draft)).toEqual(["good", "shop"]);
});

it("says once what the text speaks of that is not there, and asks for nothing again as one writes on", () => {
  const strange = at("attachment", "far");
  const { draft, missing } = edited(saying(""), `See ${strange}`);
  expect(missing).toEqual([{ kind: "attachment", id: "far", label: "far" }]);
  expect(edited(draft, `See ${strange} now`).missing).toEqual([]);
});

it("is sent with the IDs of its files, and with a name for what is not there", () => {
  const text = `Not ${at("attachment", "k1", "a.png")} but ${at("attachment", "gone", "b.png")}${at("capture", "left")}, as ${at("capture", "shop")}`;
  const draft = saying(text);
  const sent = messageOf(draft, toMarkdown(draft.document ?? {}));
  expect(sent.text).toBe(`Not ${at("attachment", "good", "good.png")} but b.png, as ${at("capture", "shop")}`);
  expect(sent.captures?.[0]?.id).toBe("shop");
});

it("is sent without words where nothing is said but what is with it", () => {
  const text = `${at("attachment", "k1")} ${at("capture", "shop")} `;
  expect(messageOf(saying(text), text)).toMatchObject({ text: "", attachmentIds: ["good", "bad"] });
});
