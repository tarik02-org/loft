import { isValidElement } from "react";
import type { ReactNode } from "react";

/** What is written in something that is drawn, as far as it can be known without drawing it. */
export function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(textOf).join("");
  }
  return isValidElement<{ readonly children?: ReactNode }>(node) ? textOf(node.props.children) : "";
}
