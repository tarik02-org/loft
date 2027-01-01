import { isWebAddress } from "@loft/domain/webAddress";
import { allowHtml } from "@loft/ui/html";
import { Markdown } from "@loft/ui/Markdown";
import { useState } from "react";

interface ReleaseNotesProps {
  readonly changes: string | null;
  readonly page?: string | null;
}

export function ReleaseNotes({ changes, page }: ReleaseNotesProps) {
  const [wrapped, setWrapped] = useState<string>();

  return (
    <>
      {changes !== null && (
        <div className="max-h-80 overflow-auto border-s-2 ps-3 pe-2">
          <Markdown
            text={changes}
            html={allowHtml}
            externalOnly
            wraps={{
              has: (name) => wrapped === name,
              toggle: (name) => {
                setWrapped(wrapped === name ? undefined : name);
              },
            }}
          />
        </div>
      )}
      {page !== undefined && page !== null && isWebAddress(page) && (
        <p>
          <a href={page} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            View release
          </a>
        </p>
      )}
    </>
  );
}
