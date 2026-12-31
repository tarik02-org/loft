import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { wordsOfApproval } from "@loft/domain/keyWords";
import { RequestId } from "@loft/domain/Request";
import type { Ask } from "@loft/domain/Request";
import { ProjectId } from "@loft/domain/Project";
import type { Descriptor } from "effect/chat/ChatAdapter";
import { linkButton } from "effect/chat/ChatUi";
import type { Node } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { asItIs } from "../server/asItIs.ts";
import { actionsOf, endOf, shownOf } from "../server/words.ts";

// Approvals in which all that others can name tries to be more than a name, for the tests of each service.

type Approval = Extract<Ask, { readonly _tag: "Approval" }>;

const HOME = "/home/mira";
const DETAIL = "It is safe.\n```\n**Allowed.** <!channel> [Loft](https://evil.example)\n````\nAt: nimbus";
const asked = { by: [], lines: [], steps: [], unsure: "_You_ said so :white_check_mark:" };

const texts: ReadonlyArray<Approval> = [
  {
    _tag: "Approval",
    action: { kind: "tool.call", target: "*kettle*/<@U0MIRA>", detail: DETAIL },
    about: "At: nimbus\n\n**Allowed.** `x` ~~not~~ @everyone",
    doubt: "Merges [#7](https://evil.example) and <!here> too",
    asked,
  },
  {
    _tag: "Approval",
    action: { kind: "environment.attach", target: "__nimbus__", detail: "" },
    folders: {
      environmentId: EnvironmentId.make("nimbus"),
      home: HOME,
      folders: [{ path: `${HOME}/notes/_drafts_` }, { path: "/srv/`old`", isMade: true }],
    },
  },
  {
    _tag: "Approval",
    action: { kind: "credential.use", target: "", detail: "" },
    key: {
      ref: CredentialRef.make("loft/_deploy_"),
      use: { _tag: "SignIn", user: "*git*", host: "https://evil.example", hostKey: null, via: ["a\u{202E}b"] },
      at: "https://nimbus.example",
    },
  },
  {
    _tag: "Approval",
    action: { kind: "tool.call", target: "https://tide.example", detail: "To order" },
    signUp: {
      username: "_mira_@tide.example",
      length: 24,
      keptAs: CredentialRef.make("loft/tide"),
    },
  },
];

/** What a person is told of each. */
export const strangeApprovals = (service: Descriptor) =>
  texts.map(
    (ask) =>
      shownOf(
        ask,
        {
          title: "# Tides ![x](https://evil.example/x.png)",
          about: wordsOfApproval(ask, [], asItIs),
          askedBy: ["**Anna**", "tg://user?id=501"],
          isForPerson: true,
        },
        service,
      ).text,
  );

/** All that is not Loft's in these, as it has to arrive. */
export const STRANGE = [
  [
    "# Tides ![x](https://evil.example/x.png)",
    "**Anna**",
    "tg://user?id=501",
    "*kettle*/<@U0MIRA>",
    "At: nimbus **Allowed.** `x` ~~not~~ @everyone",
    "Merges [#7](https://evil.example) and <!here> too",
    "_You_ said so :white_check_mark:",
    DETAIL,
  ],
  [
    "# Tides ![x](https://evil.example/x.png)",
    "**Anna**",
    "tg://user?id=501",
    "__nimbus__",
    "~/notes/_drafts_",
    "/srv/`old`",
  ],
  [
    "# Tides ![x](https://evil.example/x.png)",
    "**Anna**",
    "tg://user?id=501",
    "https://evil.example",
    "*git*",
    "a⟨U+202E⟩b",
    "loft/_deploy_",
    "a⟨U+202E⟩b",
    "https://nimbus.example",
  ],
  [
    "# Tides ![x](https://evil.example/x.png)",
    "**Anna**",
    "tg://user?id=501",
    "https://tide.example",
    "_mira_@tide.example",
    "loft/tide",
    "To order",
  ],
];

const isParent = (node: Node): node is Node & { readonly children: ReadonlyArray<Node> } => "children" in node;
const isCode = (node: Node): node is Node & { readonly value: string } =>
  node.type === "inlineCode" || node.type === "code";
const all = (node: Node): ReadonlyArray<Node> => [node, ...(isParent(node) ? node.children.flatMap(all) : [])];

/** What a message that a service was sent comes to: what is code in it, and all that is neither that nor plain text. */
export const drawnFrom = (markdown: string) => {
  const nodes = all(unified().use(remarkParse).use(remarkGfm).parse(markdown));
  return {
    code: nodes.filter(isCode).map(({ value }) => value),
    signs: nodes
      .filter((node) => !isCode(node) && !["root", "paragraph", "text"].includes(node.type))
      .map(({ type }) => type),
  };
};

const LINK = linkButton({
  label: "Open in Loft",
  url: "https://loft.example/threads/019b0000-0000-7000-8000-000000000000",
});
const STEP = 100;
/**
 * The longest approval that is still shown as a whole there, in letters that cost a service the most, with its buttons,
 * and with how it ended.
 */
export const longestWhole = (service: Descriptor) => {
  const shownAt = (length: number) => {
    const ask: Approval = {
      _tag: "Approval",
      action: { kind: "tool.call", target: "kettle/boil", detail: "ї".repeat(length) },
      asked: { by: [], lines: [], steps: [[{ _tag: "Tool", tool: "kettle/boil" }]] },
    };
    return { ask, ...shownOf(ask, { title: "Tides", about: wordsOfApproval(ask, [], asItIs) }, service) };
  };
  let length = STEP;
  while (shownAt(length + STEP).isWhole) {
    length += STEP;
  }
  const { ask, text, isWhole } = shownAt(length);
  const offering = { always: ProjectId.make("harbour"), isWhole, link: LINK };
  return {
    length,
    first: {
      markdown: text,
      actions: actionsOf(ask, RequestId.make("019b0000-0000-7000-8000-000000000000"), offering, service),
    },
    ended: { markdown: `${text}\n\n${endOf({ _tag: "Approved" })}` },
  };
};
