import { Extension } from "@tiptap/core";
import { dropCursor } from "@tiptap/pm/dropcursor";
import type { Node } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

/** Where a mention goes that is let go of at a place: within a word it would split it, so to the nearer end of that. */
export function besideWord(doc: Node, at: number): number {
  const { parent, parentOffset } = doc.resolve(at);
  if (!parent.inlineContent) {
    return at;
  }
  // Mentions and breaks are as long as this one sign.
  const textIn = (from: number, to: number) => parent.textBetween(from, to, undefined, " ");
  const before = /\S*$/.exec(textIn(0, parentOffset))?.[0].length ?? 0;
  const after = /^\S*/.exec(textIn(parentOffset, parent.content.size))?.[0].length ?? 0;
  return before === 0 || after === 0 ? at : before <= after ? at - before : at + after;
}

/** The line that shows where something lands that is dragged over the text; for a mention it is beside a word already. */
export const makeDropLine = (isMention: (transfer: DataTransfer | null) => boolean) =>
  Extension.create({
    name: "dropLine",
    addProseMirrorPlugins: () => {
      const { spec } = dropCursor({ color: "currentColor" });
      return [
        new Plugin({
          view: (view) => {
            let isMentioned = false;
            const look = ({ dataTransfer }: DragEvent) => {
              isMentioned = isMention(dataTransfer);
            };
            // Before the line is drawn, whoever has begun to listen first.
            view.dom.addEventListener("dragover", look, { capture: true });
            const posAtCoords: EditorView["posAtCoords"] = (coords) => {
              const found = view.posAtCoords(coords);
              return found === null || !isMentioned ? found : { ...found, pos: besideWord(view.state.doc, found.pos) };
            };
            // The library asks only the view where the pointer is.
            const asked: EditorView = Object.create(view, { posAtCoords: { value: posAtCoords } });
            const line = spec.view?.(asked);
            return {
              ...(line?.update === undefined ? {} : { update: line.update.bind(line) }),
              destroy: () => {
                view.dom.removeEventListener("dragover", look, { capture: true });
                line?.destroy?.();
              },
            };
          },
        }),
      ];
    },
  });
