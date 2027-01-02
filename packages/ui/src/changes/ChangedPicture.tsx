import { mimeTypeOf } from "@loft/domain/mimeType";
import type { ChangedFile } from "@loft/domain/Repository";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { useEffect, useRef, useState } from "react";

import { readPictureBytes } from "#/changes/pictureBytes.ts";
import type { PictureBytes } from "#/changes/pictureBytes.ts";
import { cn } from "#/base/utils.ts";
import { MediaButton, MediaGroup } from "#/media/Media.tsx";

/** In bytes. A larger one is not loaded only because somebody goes past it. */
const LARGEST = 20 * 1024 * 1024;
/** So far before it comes in sight it is loaded, in pixels. */
const NEAR = "200px";

/** Where a picture is as it was before the changes, and as it is with them. */
export interface ChangedPictures {
  readonly before?: string | undefined;
  readonly now?: string | undefined;
}

export const isPicture = (path: string): boolean => mimeTypeOf(path).startsWith("image/");
export const isDrawing = (path: string): boolean => mimeTypeOf(path) === "image/svg+xml";

interface ChangedPictureProps {
  readonly file: Pick<ChangedFile, "path" | "from" | "kind">;
  readonly pictures: ChangedPictures;
}

/** A picture before and after beside each other, or below each other where there is little room. */
export function ChangedPicture({ file: { path, from, kind }, pictures: { before, now } }: ChangedPictureProps) {
  const areBoth = before !== undefined && now !== undefined;

  return (
    <MediaGroup>
      <div className="@container">
        <div className={cn("grid gap-3 p-3", areBoth && "@[36rem]:grid-cols-2")}>
          {before !== undefined && (
            <Side key={before} url={before} path={from ?? path} label={kind === "Deleted" ? "Deleted" : "Before"} />
          )}
          {now !== undefined && (
            <Side
              key={now}
              url={now}
              path={path}
              label={kind === "Added" || kind === "Untracked" ? "Added" : "After"}
            />
          )}
        </div>
      </div>
    </MediaGroup>
  );
}

interface SideProps {
  readonly url: string;
  readonly path: string;
  readonly label: string;
}

function Side({ url, path, label }: SideProps) {
  const box = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState<PictureBytes>();
  const [pixels, setPixels] = useState<string>();
  const [isBroken, setIsBroken] = useState(false);

  useEffect(() => {
    let stop: (() => void) | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          observer.disconnect();
          stop = Effect.runCallback(readPictureBytes(url), {
            onExit: (exit) => {
              if (Exit.isSuccess(exit)) {
                setRead(exit.value);
              }
            },
          });
        }
      },
      { rootMargin: NEAR },
    );
    if (box.current !== null) {
      observer.observe(box.current);
    }

    return () => {
      observer.disconnect();
      stop?.();
    };
  }, [url]);

  const name = PosixPath.name(path);
  const bytes = read?._tag === "There" ? read.bytes : undefined;
  const problem =
    read?._tag === "Missing"
      ? read.why
      : bytes !== undefined && bytes > LARGEST
        ? "It is too large to show here"
        : isBroken
          ? "It can't be shown as a picture"
          : undefined;
  const facts = [pixels, bytes === undefined ? undefined : FileSize.say(bytes)].filter((fact) => fact !== undefined);

  return (
    <figure className="grid min-w-0 gap-1.5">
      <div
        ref={box}
        className="flex h-56 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/40 p-2"
      >
        {problem !== undefined ? (
          <p className="px-3 text-center text-xs wrap-anywhere text-muted-foreground">{problem}</p>
        ) : (
          read !== undefined && (
            <MediaButton
              aria-label={`${label}: ${name}`}
              className="flex max-h-full min-h-0 max-w-full cursor-zoom-in items-center justify-center rounded-sm"
              media={{ id: url, kind: "picture", url, name, says: `${label}: ${name}` }}
            >
              <img
                src={url}
                alt=""
                className="picture-ground max-h-51 min-h-4 max-w-full min-w-4 object-contain"
                onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                  // A drawing has no pixels, and browsers make up a size for it.
                  setPixels(isDrawing(path) ? undefined : `${naturalWidth} × ${naturalHeight}`);
                }}
                onError={() => {
                  setIsBroken(true);
                }}
              />
            </MediaButton>
          )
        )}
      </div>
      <figcaption className="flex min-h-4 gap-2 text-2xs text-muted-foreground tabular-nums">
        <span className="text-foreground">{label}</span>
        {facts.join(" · ")}
      </figcaption>
    </figure>
  );
}
