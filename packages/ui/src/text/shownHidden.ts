import { showHidden } from "@loft/domain/hiddenText";
import type { Nodes, Root } from "hast";

const ADDRESSES = new Set(["href", "src"]);

function show(node: Nodes): void {
  if (node.type === "text" || node.type === "raw") {
    node.value = showHidden(node.value);
  }
  if (node.type === "element") {
    for (const [name, value] of Object.entries(node.properties)) {
      if (typeof value === "string" && !ADDRESSES.has(name)) {
        node.properties[name] = showHidden(value);
      } else if (Array.isArray(value)) {
        node.properties[name] = value.map((one) => (typeof one === "string" ? showHidden(one) : one));
      }
    }
  }
  if ("children" in node) {
    node.children.forEach(show);
  }
}

/** As `showHidden`, after a text is read: before that, one that is written as `&#8203;` is not there yet. */
export const shownHidden = () => (tree: Root) => {
  show(tree);
};
