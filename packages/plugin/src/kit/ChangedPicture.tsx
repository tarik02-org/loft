import type { LfsPointer, LfsPointers } from "@loft/domain/LfsPointer";
import type { PicturePlace } from "@loft/domain/LineComment";
import { mimeTypeOf, shownAs } from "@loft/domain/mimeType";
import type { ChangedFile } from "@loft/domain/Repository";
import { Choice } from "@loft/ui/Choice";
import { Pins } from "@loft/ui/Pins";
import type { Pinning } from "@loft/ui/Pins";
import { Comparison, Divider, isResized, sayShare, sizeOfBoth, WAYS } from "@loft/ui/Comparison";
import type { Pair, Size, Way } from "@loft/ui/Comparison";
import { HoldFile } from "@loft/ui/HoldFile";
import { Button, buttonVariants } from "@loft/ui/button";
import { MediaButton, MediaGroup, Video } from "@loft/ui/media";
import type { Media } from "@loft/ui/media";
import { onNear } from "@loft/ui/near";
import { savePicture } from "@loft/ui/pictures";
import { Slider } from "@loft/ui/slider";
import { cn } from "@loft/ui/utils";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Columns2Icon, DownloadIcon, Maximize2Icon } from "lucide-react";
import { use, useEffectEvent, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import { useFork } from "../client/effects.ts";
import { usePreference } from "../client/view.tsx";
import { readPictureBytes } from "./pictureBytes.ts";
import type { PictureBytes } from "./pictureBytes.ts";

/** In bytes. A larger picture is not loaded only because somebody goes past it. */
const LARGEST = 20 * 1024 * 1024;
/** What a file that is not shown says of its type: `PDF`. */
const ENDING = /[^.]\.([a-z0-9]{1,8})$/i;
/** So far before it comes in sight it is asked for, in pixels. */
const NEAR = 600;
/** Of the height of the window. */
const TALLEST = "70svh";

/** In pixels. Of a narrower one the divider would leave nothing: it can be compared in the large view. */
const NARROWEST = 48;

const SIDE = "side";
const SHOWN = [{ id: SIDE, name: "Side by side", icon: Columns2Icon }, ...WAYS] as const;
const Shown = Schema.Literals([SIDE, "swipe", "overlay", "difference"]);

/** Where a file is as it was before the changes, and as it is with them. */
export interface ChangedPictures {
  readonly before?: string | undefined;
  readonly now?: string | undefined;
}

interface ChangedPictureProps {
  readonly file: Pick<ChangedFile, "path" | "from" | "kind">;
  readonly pictures: ChangedPictures;
  /** What the repository has in its place, if that is in Git LFS. */
  readonly stored?: LfsPointers | undefined;
  readonly pinning: Pinning;
}

/** What was read, by its address, which is another one for other contents: a file that is drawn again has its height. */
const known = new Map<string, PictureBytes>();

/** In its own proportions and no larger than it is, before anything of it is loaded. */
const roomFor = ({ width, height }: Size): CSSProperties => ({
  aspectRatio: `${width} / ${height}`,
  width: `min(100%, ${width}px, calc(${TALLEST} * ${width / height}))`,
});
/** Nothing is known of how large a video is. */
const VIDEO = roomFor({ width: 640, height: 360 });

/** Until somebody is about to see it. */
const comesNear = (element: Element | null) =>
  Effect.callback<void>((resume) => {
    const stop =
      element === null
        ? undefined
        : onNear(element, NEAR, () => {
            resume(Effect.void);
          });
    return Effect.sync(() => {
      stop?.();
    });
  });

interface SideOf {
  readonly side: PicturePlace["side"];
  readonly url: string;
  readonly path: string;
  readonly label: string;
  readonly stored: LfsPointer | undefined;
}

/**
 * A file before and after: a picture beside or over the other one, a video or a sound to be played, and all else that is
 * no text with its size, to be saved.
 */
export function ChangedPicture({
  file: { path, from, kind },
  pictures: { before, now },
  stored,
  pinning,
}: ChangedPictureProps) {
  const box = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState<ReadonlyMap<string, PictureBytes>>(known);
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = usePreference("changes/pictures", Shown, SIDE);
  const [share, setShare] = useState(0.5);
  const holdFile = use(HoldFile);

  const learn = (found: ReadonlyArray<readonly [url: string, PictureBytes]>) => {
    for (const [url, one] of found) {
      // The address of a pointer of Git LFS stays when the file is fetched.
      if (one._tag === "There" && one.size !== undefined) {
        known.set(url, one);
      }
    }
    holdFile(() => {
      setRead((all) => new Map([...all, ...found]));
    });
  };
  const choose = (way: (typeof SHOWN)[number]["id"]) => {
    holdFile(() => {
      setChosen(way);
    }, path);
  };
  const fail = (url: string) => {
    setBroken((all) => new Set(all).add(url));
  };

  const sides: ReadonlyArray<SideOf> = [
    ...(before === undefined
      ? []
      : [
          {
            side: "old" as const,
            url: before,
            path: from ?? path,
            label: kind === "Deleted" ? "Deleted" : "Before",
            stored: stored?.before,
          },
        ]),
    ...(now === undefined
      ? []
      : [
          {
            side: "new" as const,
            url: now,
            path,
            label: kind === "Added" || kind === "Untracked" ? "Added" : "After",
            stored: stored?.now,
          },
        ]),
  ];
  const readAll = useEffectEvent(() =>
    Effect.forEach(
      sides.filter(({ url }) => !known.has(url)),
      ({ url, path: at }) =>
        Effect.map(readPictureBytes(url, { isPicture: shownAs(at) === "picture" }), (found) => [url, found] as const),
      { concurrency: 2 },
    ).pipe(
      // Both at once, so that what stands below moves once.
      Effect.map(learn),
    ),
  );
  // It is another one for other files.
  useFork(() => comesNear(box.current).pipe(Effect.andThen(Effect.suspend(readAll))), []);

  const drawn = sides.map((side) => drawnOf(side, read.get(side.url), broken.has(side.url)));
  const [first, second] = drawn;
  const pair =
    first?.picture === undefined || second?.picture === undefined
      ? undefined
      : { before: first.picture, now: second.picture };
  const canChoose = pair !== undefined && sizeOfBoth(pair).width >= NARROWEST;
  const way = !canChoose || chosen === SIDE ? undefined : chosen;
  const compared: Media | undefined = pair && {
    id: `${before} ${now}`,
    kind: "picture",
    url: pair.now.url,
    name: PosixPath.name(path),
    says: `Before and after: ${PosixPath.name(path)}`,
    compared: { pair, way: chosen === SIDE ? "swipe" : chosen, onWay: choose },
  };
  const wordsOf = (side: Drawn) => <Words key={side.url} {...side} isResized={pair !== undefined && isResized(pair)} />;
  const pinsOn = (side: Drawn): Pinning => ({
    ...pinning,
    pins: drawn.length === 1 ? pinning.pins : pinning.pins.filter(({ place }) => place.side === side.side),
  });

  return (
    <MediaGroup
      {...(compared === undefined
        ? {}
        : {
            all: (tell) => {
              tell([...drawn.map(({ media }) => media), compared]);
            },
          })}
    >
      <div ref={box} className="@container relative px-3 pb-3">
        {canChoose && (
          <span className="absolute end-3 top-1 z-1">
            <Choice label="Comparison" options={SHOWN} value={way ?? SIDE} onChange={choose} />
          </span>
        )}
        {way === undefined || compared === undefined || pair === undefined ? (
          <div className={cn("grid gap-x-3 gap-y-2", drawn.length > 1 && "@[36rem]:grid-cols-2")}>
            {drawn.map((side) => (
              <figure key={side.url} className="min-w-0">
                <figcaption className={LINE}>
                  {wordsOf(side)}
                  {side.as === "picture" && side.isRead && side.problem === undefined && <Large media={side.media} />}
                </figcaption>
                <Contents
                  {...side}
                  pinning={pinsOn(side)}
                  onSize={(size) => {
                    learn([[side.url, { _tag: "There", bytes: side.bytes, size }]]);
                  }}
                  onError={() => {
                    fail(side.url);
                  }}
                />
              </figure>
            ))}
          </div>
        ) : (
          <figure>
            <figcaption className={cn(LINE, "flex-wrap pe-36")}>
              {drawn.map(wordsOf)}
              <Large media={compared} />
              {way === "overlay" && (
                <span className="ms-auto w-full @[36rem]:w-32">
                  <Slider
                    aria-label="How much of the new one is seen"
                    value={share}
                    min={0}
                    max={1}
                    step={0.01}
                    say={sayShare}
                    onChange={setShare}
                  />
                </span>
              )}
            </figcaption>
            <Over
              pair={pair}
              way={way}
              label={PosixPath.name(path)}
              pinning={pinning}
              share={share}
              onShare={setShare}
              onError={fail}
            />
          </figure>
        )}
      </div>
    </MediaGroup>
  );
}

const LINE = "flex min-h-9 items-center gap-x-3 py-1 text-2xs text-muted-foreground tabular-nums";

interface Drawn extends SideOf {
  readonly as: ReturnType<typeof shownAs>;
  readonly media: Media;
  readonly isRead: boolean;
  readonly bytes: number | undefined;
  /** Why it is not shown. */
  readonly problem: string | undefined;
  /** In pixels, if it is a picture that has any. */
  readonly size: Size | undefined;
  readonly saved: number | undefined;
  /** As it lies over another one: only what is shown, and of which it is known how large it is. */
  readonly picture: Pair["now"] | undefined;
}

function drawnOf(side: SideOf, read: PictureBytes | undefined, isBroken: boolean): Drawn {
  const { url, path, label, stored } = side;
  const as = shownAs(path);
  const name = PosixPath.name(path);
  const { bytes, size } = read?._tag === "There" ? read : {};
  const saved = stored?.size ?? bytes;
  const problem =
    read?._tag === "Missing"
      ? read.why
      : stored !== undefined && bytes !== undefined && bytes !== stored.size
        ? "Only its Git LFS pointer is there"
        : as === "picture" && saved !== undefined && saved > LARGEST
          ? "It is too large to show here"
          : isBroken
            ? `It can't be ${as === "picture" ? "shown as a picture" : "played here"}`
            : undefined;
  return {
    ...side,
    as,
    media: { id: url, kind: as === "picture" ? "picture" : "video", url, name, says: `${label}: ${name}` },
    isRead: read !== undefined,
    bytes,
    problem,
    size,
    saved,
    picture: as === "picture" && problem === undefined && size !== undefined ? { url, size } : undefined,
  };
}

/** Opens it over the page, as a press on the picture is for a comment. */
const Large = ({ media }: { readonly media: Media }) => (
  <MediaButton
    aria-label={`Open ${media.says ?? media.name}`}
    title="Open large"
    className={cn(buttonVariants({ size: "icon-xs", variant: "ghost-muted" }), "-ms-2 max-md:size-9")}
    media={media}
  >
    <Maximize2Icon />
  </MediaButton>
);

/** What a side is, and how large. */
function Words({ path, label, as, size, saved, isResized: isOther }: Drawn & { readonly isResized: boolean }) {
  const type = as === undefined ? ENDING.exec(PosixPath.name(path))?.[1]?.toUpperCase() : undefined;
  // A drawing has no pixels.
  const pixels =
    size === undefined || mimeTypeOf(path) === "image/svg+xml" ? undefined : `${size.width} × ${size.height}`;
  const facts: ReadonlyArray<ReactNode> = [
    type,
    pixels === undefined ? undefined : isOther ? <span className="text-foreground">{pixels}</span> : pixels,
    saved === undefined ? undefined : FileSize.say(saved),
  ].filter((fact) => fact !== undefined);
  return (
    <span>
      <span className="pe-2 text-foreground">{label}</span>
      {facts.map((fact, place) => (
        // oxlint-disable-next-line react/no-array-index-key -- they stay in this order
        <span key={place}>
          {place > 0 && " · "}
          {fact}
        </span>
      ))}
    </span>
  );
}

interface ContentsProps extends Drawn {
  readonly pinning: Pinning;
  readonly onSize: (size: Size) => void;
  readonly onError: () => void;
}

/** One side by itself. */
function Contents({ side, url, label, as, media, isRead, problem, size, pinning, onSize, onError }: ContentsProps) {
  if (problem !== undefined) {
    return (
      <p className="flex min-h-16 items-center justify-center rounded-md bg-muted/40 px-3 text-center text-xs wrap-anywhere text-muted-foreground">
        {problem}
      </p>
    );
  }
  if (as === "video" || as === "sound") {
    return (
      <div className={as === "sound" ? "h-12" : undefined} style={as === "sound" ? undefined : VIDEO}>
        {isRead && (
          <Video
            media={media}
            className={cn("size-full rounded-sm", as === "sound" && "bg-transparent")}
            onError={onError}
          />
        )}
      </div>
    );
  }
  if (as === undefined) {
    return (
      <Button
        size="sm"
        variant="outline"
        aria-label={`Download ${label.toLowerCase()}: ${media.name}`}
        disabled={!isRead}
        onClick={() => {
          savePicture({ url, name: media.name });
        }}
      >
        <DownloadIcon />
        Download
      </Button>
    );
  }
  return isRead ? (
    <div
      className={cn("relative min-w-4", size === undefined && "w-fit max-w-full")}
      style={size === undefined ? undefined : roomFor(size)}
    >
      <img
        src={url}
        alt={`${label}: ${media.name}`}
        className={cn("picture-ground rounded-sm", size === undefined ? "max-h-[70svh] max-w-full" : "size-full")}
        onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
          if (size === undefined && naturalWidth > 0 && naturalHeight > 0) {
            onSize({ width: naturalWidth, height: naturalHeight });
          }
        }}
        onError={onError}
      />
      {size !== undefined && (
        <Pins {...pinning} label={media.name} room={size} pictures={{ [side]: size }} sidesAt={() => [side]} />
      )}
    </div>
  ) : (
    <div className="h-56" />
  );
}

interface OverProps {
  readonly pair: Pair;
  readonly way: Way;
  readonly label: string;
  readonly pinning: Pinning;
  readonly share: number;
  readonly onShare: (share: number) => void;
  readonly onError: (url: string) => void;
}

const seenAt = (x: number, way: Way, share: number): ReadonlyArray<"old" | "new"> => {
  if (way === "swipe") {
    return [x < share ? "old" : "new"];
  }
  if (way === "overlay" && share < 0.5) {
    return share === 0 ? ["old"] : ["old", "new"];
  }
  return way === "overlay" && share === 1 ? ["new"] : ["new", "old"];
};

/** Both, one over the other. */
const Over = ({ pair, way, label, pinning, share, onShare, onError }: OverProps) => (
  <div className="relative" style={roomFor(sizeOfBoth(pair))}>
    <span className="absolute inset-0 overflow-hidden rounded-sm">
      <Comparison pair={pair} way={way} share={share} onError={onError} />
    </span>
    <Pins
      {...pinning}
      label={label}
      room={sizeOfBoth(pair)}
      pictures={{ old: pair.before.size, new: pair.now.size }}
      sidesAt={(x) => seenAt(x, way, share)}
    />
    {way === "swipe" && <Divider share={share} onShare={onShare} />}
  </div>
);
