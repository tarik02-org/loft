import { showHidden } from "@loft/domain/hiddenText";
import type { ItemLook } from "@loft/plugin/web/Item";
import { PaperclipIcon } from "lucide-react";
import type { ReactNode } from "react";

import { said, titleOf } from "../Sent.ts";
import type { Sent } from "../Sent.ts";

interface SentLookProps {
  readonly data: Sent;
  readonly children: (look: ItemLook) => ReactNode;
}

/** Which files went to a chat. */
export const SentLook = ({ data, children }: SentLookProps) =>
  children({
    icon: <PaperclipIcon aria-hidden className="size-4 text-icon-muted" />,
    title: showHidden(titleOf(data)),
    summary: showHidden(data.files.map(said).join(", ")),
    details: (
      <p data-find="" className="text-xs wrap-anywhere whitespace-pre-line select-text">
        {showHidden(data.files.map(said).join("\n"))}
      </p>
    ),
  });
