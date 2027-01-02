import { mentionsIn, renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import type { Capture } from "@loft/domain/Capture";
import { showHidden } from "@loft/domain/hiddenText";
import { useFirstFocus } from "#/base/firstFocus.ts";
import { AttachedLabel, COPIED, mentionChip, MentionLabel } from "#/text/MentionChip.tsx";
import { Popover, PopoverPopup, PopoverTrigger } from "#/base/popover.tsx";
import { Spinner } from "#/base/spinner.tsx";
import { cn } from "#/base/utils.ts";
import { Tip } from "#/base/Tip.tsx";
import { MediaButton } from "#/media/Media.tsx";
import { ExternalLinkIcon, ScanTextIcon } from "lucide-react";
import type { ReactNode } from "react";

import { RemoveTile } from "#/base/RemoveTile.tsx";
import { pictureNamed } from "#/page/pictures.ts";

interface CaptureFile {
  readonly id: string;
  readonly name: string;
  /** The address of an image. */
  readonly preview: string | undefined;
  readonly state:
    | { readonly _tag: "Uploading" }
    | { readonly _tag: "Done" }
    | { readonly _tag: "Failed"; readonly reason: string };
}

interface CaptureTileProps {
  readonly capture: Pick<Capture, "title" | "source" | "url" | "text">;
  readonly files: ReadonlyArray<CaptureFile>;
  /** Its text, where that is not all here. */
  readonly body?: ReactNode;
  /** Without it, it is sent already. */
  readonly onRemove?: () => void;
}

export const CaptureText = ({ text }: { readonly text: string }) => (
  <pre className="rounded-md border bg-code px-3 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap select-text">
    {showHidden(text)}
  </pre>
);

const hostOf = (url: string | null) => (url === null ? undefined : (URL.parse(url)?.host ?? url));
/** Of what strangers can write as an address, only what a browser shows as a page. */
const isPage = (url: string) => /^https?:\/\//i.test(url);

type CapturePopupProps = Pick<CaptureTileProps, "capture" | "files" | "body">;

/** All that the agent gets of it. */
function CapturePopup({ capture: { title, source, url, text }, files, body }: CapturePopupProps) {
  const firstFocus = useFirstFocus();
  const [from] = mentionsIn(source ?? "");
  return (
    <PopoverPopup {...firstFocus} width="lg" side="top" align="start">
      <div className="grid max-h-[min(32rem,70vh)] w-full gap-3 overflow-y-auto text-sm">
        <h2 className="font-medium wrap-anywhere">{showHidden(title)}</h2>
        {(from !== undefined || url !== null) && (
          <p className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {from !== undefined && (
              <span className={mentionChip()}>
                <MentionLabel mention={from} />
              </span>
            )}
            {url !== null &&
              (isPage(url) ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-w-0 items-center gap-1 hover:text-foreground hover:underline"
                >
                  <span className="truncate">{url}</span>
                  <ExternalLinkIcon className="size-3 shrink-0" />
                </a>
              ) : (
                <span className="truncate">{url}</span>
              ))}
          </p>
        )}
        {files.map(({ id, name, preview }) =>
          preview === undefined ? (
            <p key={id} className="text-xs text-muted-foreground">
              With the file {name}
            </p>
          ) : (
            <Tip key={id} says={name}>
              <MediaButton
                media={{
                  id,
                  kind: "picture",
                  url: preview,
                  name,
                  openTab: () => {
                    window.open(preview, "_blank", "noopener,noreferrer");
                  },
                }}
                className="w-fit max-w-full cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <img
                  src={preview}
                  alt={name}
                  {...pictureNamed(name)}
                  className="max-h-64 max-w-full rounded-md border object-contain"
                />
              </MediaButton>
            </Tip>
          ),
        )}
        {text !== "" && (body ?? <CaptureText text={text} />)}
      </div>
    </PopoverPopup>
  );
}

/** What was captured, where a text speaks of it. */
export const CaptureInText = ({ mention, capture, files, body }: CapturePopupProps & { readonly mention: Mention }) => {
  const plain = showHidden(capture.title);
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`Look at ${plain}`}
            className={mentionChip("cursor-pointer select-text hover:bg-foreground/[0.14]")}
            {...{ [COPIED]: renderMention(mention) }}
          />
        }
      >
        <AttachedLabel
          kind="capture"
          look={{ name: plain, preview: files.find(({ preview }) => preview !== undefined)?.preview }}
        />
      </PopoverTrigger>
      <CapturePopup capture={capture} files={files} body={body} />
    </Popover>
  );
};

/** What was captured, small. Pressing it shows all that the agent gets. */
export function CaptureTile({ capture, files, body, onRemove }: CaptureTileProps) {
  const { title, source, url } = capture;
  const image = files.find(({ preview }) => preview !== undefined);
  const failed = files.map(({ state }) => state).find((state) => state._tag === "Failed");
  const [from] = mentionsIn(source ?? "");
  // What stands there may hide characters that the agent reads.
  const plain = showHidden(title);
  return (
    <div
      className={cn(
        "relative h-16 max-w-64 min-w-40 overflow-hidden rounded-lg border bg-background text-foreground",
        failed === undefined ? "border-border/80" : "border-destructive",
      )}
    >
      <Popover>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={`Look at ${plain}`}
              className="flex size-full cursor-pointer items-center gap-2 pe-7 text-start text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          }
        >
          {image === undefined ? (
            <ScanTextIcon className="ms-2.5 size-4 shrink-0 text-icon-muted" />
          ) : (
            <img
              src={image.preview}
              alt=""
              {...pictureNamed(image.name)}
              className="h-full w-16 shrink-0 object-cover"
            />
          )}
          <span className="min-w-0">
            <span className="line-clamp-2 font-medium wrap-anywhere">{plain}</span>
            <span
              className={cn("block truncate text-muted-foreground", failed !== undefined && "text-error-foreground")}
            >
              {failed?.reason ?? from?.label ?? hostOf(url)}
            </span>
          </span>
        </PopoverTrigger>
        <CapturePopup capture={capture} files={files} body={body} />
      </Popover>
      {files.some(({ state }) => state._tag === "Uploading") && (
        <span className="pointer-events-none absolute inset-0 grid place-items-center bg-background/60">
          <Spinner size="sm" />
        </span>
      )}
      {onRemove !== undefined && <RemoveTile name={plain} onRemove={onRemove} />}
    </div>
  );
}
