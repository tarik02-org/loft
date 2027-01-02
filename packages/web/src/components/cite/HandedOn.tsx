import { useFilesNow } from "@loft/client/queries/files";
import { citedAs, CitedContext } from "@loft/client/thread/cited";
import { quotationsOf } from "@loft/client/thread/quotations";
import type { Attachment } from "@loft/domain/Attachment";
import type { Capture } from "@loft/domain/Capture";
import { looseFiles } from "@loft/domain/Citation";
import type { Along } from "@loft/domain/Citation";
import { CaptureTile } from "@loft/ui/CaptureTile";
import { cn } from "@loft/ui/utils";
import type { ReactNode } from "react";

import { QuotationBlock } from "#/components/cite/Citation.tsx";
import { Files } from "#/components/timeline/Files.tsx";
import { capturedFiles } from "#/components/timeline/WithAttached.tsx";

/** What was captured, with the files that belong to it. */
export function CaptureOf({
  capture,
  files,
  body,
}: {
  readonly capture: Pick<Capture, "source" | "text" | "title" | "url">;
  readonly files: ReadonlyArray<Attachment>;
  readonly body?: ReactNode;
}) {
  const now = useFilesNow(files);
  return <CaptureTile capture={capture} body={body} files={capturedFiles(files, now)} />;
}

interface HandedOnProps {
  readonly along: Along | undefined;
  readonly className?: string;
}

const NOTHING: Along = {};

/** What goes along with something that an agent wrote: words of others as they were said, captures and files. */
export function HandedOn({ along = NOTHING, className }: HandedOnProps) {
  const { citations = [], captures = [], attachments = [] } = along;
  const files = looseFiles(along);
  return (
    citations.length + captures.length + files.length > 0 && (
      <CitedContext value={citations}>
        <div className={cn("grid min-w-0 gap-3", className)}>
          {quotationsOf(citations.map((one) => citedAs(one, "Message"))).map((quotation, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- They have nothing but their order.
            <QuotationBlock key={index} quotation={quotation} />
          ))}
          {captures.length > 0 && (
            <ul aria-label="Captures" className="flex flex-wrap gap-2">
              {captures.map((capture, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- The same may have been captured twice.
                <li key={index}>
                  <CaptureOf
                    capture={capture}
                    files={attachments.filter(({ id }) => capture.attachmentIds.includes(id))}
                  />
                </li>
              ))}
            </ul>
          )}
          {files.length > 0 && <Files files={files} />}
        </div>
      </CitedContext>
    )
  );
}
