import type { SlashCall } from "@loft/client/commands/slash";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * Shows a message that is a command as one: its word has a colour of its own, as it is done and not sent, and behind it
 * stands what it takes until something is written there.
 */
export const commandLook = (calledIn: (message: string) => SlashCall | undefined): Plugin =>
  new Plugin({
    props: {
      decorations: ({ doc }) => {
        const first = doc.firstChild;
        if (first?.isTextblock !== true || first.type.spec.code === true || !first.textContent.startsWith("/")) {
          return null;
        }
        const call = calledIn(doc.textBetween(0, doc.content.size, "\n", " "));
        if (call === undefined) {
          return null;
        }
        const { word, takes } = call.command.slash;
        const isAsking = takes !== undefined && takes !== "" && call.text === "" && /\s$/.test(first.textContent);
        return DecorationSet.create(doc, [
          Decoration.inline(1, word.length + 2, { class: "text-primary" }),
          ...(isAsking ? [Decoration.node(0, first.nodeSize, { "data-takes": takes })] : []),
        ]);
      },
    },
  });
