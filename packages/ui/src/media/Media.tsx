import { createContext, Suspense, useContext, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, MouseEvent, ReactNode, RefObject } from "react";

import { dialogLater, DialogPresence } from "#/base/dialogs.tsx";
import { focused } from "#/base/standIn.ts";
import { cn } from "#/base/utils.ts";
import { withDrawn } from "#/media/inOrder.ts";
import type { VideoPlayerProps } from "#/media/VideoPlayer.tsx";
import { InFrontContext, useIsHere } from "#/page/here.tsx";
import { savePicture } from "#/page/pictures.ts";
import { OPENS } from "#/text/opens.ts";
import { Boundary } from "#/trouble/Boundary.tsx";
import { later } from "#/trouble/later.ts";

// Pictures and videos open over the page, all that stand together one after the other. Here is what the first page needs
// of that: the viewer and the player come later.

const Viewer = dialogLater(() => import("#/media/MediaViewer.tsx").then((part) => part.MediaViewer));
const Player = later(() => import("#/media/VideoPlayer.tsx").then((part) => part.VideoPlayer));

/** A picture or a video, and what can be done with it. */
export interface Media {
  /** The same wherever it is shown, so that it is one in the viewer. */
  readonly id: string;
  readonly kind: "picture" | "video";
  readonly url: string;
  /** As a file, which it is saved as. */
  readonly name: string;
  /** What is in it, where somebody has said so. */
  readonly says?: string | undefined;
  /** Opens it in a tab, in the way that was pressed. Nothing where no tab shows it. */
  readonly openTab?: (() => void) | undefined;
  /** Leads to the message that it came with. */
  readonly goTo?: (() => void) | undefined;
  readonly download?: (() => void) | undefined;
  /** Tells why it can't be shown, once that is so. */
  readonly why?: ((tell: (words: string) => void) => void) | undefined;
}

/** Tells of all that there are, also of those that are not drawn. It may take a while, and may not be known at all. */
export type AllMedia = (tell: (all: ReadonlyArray<Media>) => void) => void;

interface Group {
  /** Has it be one of them, for as long as it is drawn. */
  readonly join: (element: HTMLElement, media: Media) => () => void;
  readonly show: (pressed: Media) => void;
}
const GroupContext = createContext<Group | undefined>(undefined);

interface Shown {
  readonly all: ReadonlyArray<Media>;
  /** By its ID. */
  readonly first: string;
  readonly opener: HTMLElement | null;
}

/** As they follow each other on the page. */
const byPlace = ([one]: readonly [HTMLElement, Media], [other]: readonly [HTMLElement, Media]): number =>
  (one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) === 0 ? 1 : -1;

interface MediaGroupProps {
  /** Without it there are those that are drawn in it. */
  readonly all?: AllMedia | undefined;
  readonly children: ReactNode;
}

/** Around pictures and videos that stand together: whoever opens one goes on to the others. */
export function MediaGroup({ all, children }: MediaGroupProps) {
  const [drawn] = useState(() => new Map<HTMLElement, Media>());
  const [shown, setShown] = useState<Shown>();
  const [group] = useState(() => ({
    join: (element: HTMLElement, media: Media) => {
      drawn.set(element, media);
      return () => {
        drawn.delete(element);
      };
    },
  }));

  const show = (pressed: Media) => {
    const here = [...drawn].toSorted(byPlace).map(([, media]) => media);
    const opened: Shown = { all: withDrawn([], here), first: pressed.id, opener: focused() };
    setShown(opened);
    all?.((known) => {
      setShown((now) => (now === opened ? { ...opened, all: withDrawn(known, here) } : now));
    });
  };

  return (
    <GroupContext value={{ ...group, show }}>
      {children}
      <DialogPresence>
        {shown === undefined ? undefined : (
          <Viewer
            {...shown}
            elementOf={(id) => [...drawn].find(([element, media]) => media.id === id && element.isConnected)?.[0]}
            onClose={() => {
              setShown(undefined);
            }}
          />
        )}
      </DialogPresence>
    </GroupContext>
  );
}

/** The same, unless something around it holds them together already, as a thread does. */
export const LooseMedia = ({ children }: Pick<MediaGroupProps, "children">) =>
  useContext(GroupContext) === undefined ? <MediaGroup>{children}</MediaGroup> : children;

/** Has what is drawn be one of its group. What it answers opens that in the viewer. */
function useMedia(element: RefObject<HTMLElement | null>, media: Media): () => void {
  const group = useContext(GroupContext);
  const join = group?.join;
  useLayoutEffect(
    // Of some it is only known once they are there where they are from.
    () => (element.current === null || media.url === "" ? undefined : join?.(element.current, media)),
    [element, join, media],
  );
  return () => {
    group?.show(media);
  };
}

interface MediaButtonProps extends Omit<ComponentProps<"button">, "type" | "onClick" | "ref"> {
  readonly media: Media;
  /** Called before the viewer comes. */
  readonly onShow?: () => void;
}

const isForTab = ({ ctrlKey, metaKey, altKey }: MouseEvent): boolean => ctrlKey || metaKey || altKey;

function Pressed({ media, onShow, children, ...props }: MediaButtonProps) {
  const element = useRef<HTMLButtonElement>(null);
  /** The click that comes of the middle button says nothing of that. */
  const isMiddle = useRef(false);
  const show = useMedia(element, media);
  const { openTab } = media;
  return (
    <button
      aria-haspopup="dialog"
      {...props}
      {...(openTab === undefined ? {} : OPENS)}
      ref={element}
      type="button"
      onMouseDown={({ button }) => {
        isMiddle.current = button === 1;
      }}
      onClick={(event) => {
        const wantsTab = isMiddle.current || isForTab(event);
        isMiddle.current = false;
        if (wantsTab && openTab !== undefined) {
          openTab();
          return;
        }
        onShow?.();
        show();
      }}
    >
      {children}
    </button>
  );
}

/** A picture to press, which opens it in the viewer, or in a tab with `Mod` or the middle button. */
export const MediaButton = (props: MediaButtonProps) => (
  <LooseMedia>
    <Pressed {...props} />
  </LooseMedia>
);

interface VideoProps extends Pick<VideoPlayerProps, "className" | "onError"> {
  readonly media: Media;
}

/** As large as the player, which comes a moment later. */
const BareVideo = ({ media, className, onError, controls }: VideoProps & { readonly controls: boolean }) => (
  // oxlint-disable-next-line jsx-a11y/media-has-caption -- a file has none of its own
  <video
    aria-label={media.name}
    src={media.url}
    controls={controls}
    playsInline
    preload="metadata"
    className={cn("bg-black object-contain", className)}
    onError={onError}
  />
);

function InPlace({ media, ...props }: VideoProps) {
  const element = useRef<HTMLSpanElement>(null);
  const show = useMedia(element, media);
  const isSeen = [useContext(InFrontContext), useIsHere()].every(Boolean);
  const { url, name } = media;
  const download = () => {
    savePicture({ url, name });
  };
  return (
    <span ref={element} className="contents">
      {/* Where the player can't be loaded, the browser has one. */}
      <Boundary instead={() => <BareVideo media={media} {...props} controls />}>
        <Suspense fallback={<BareVideo media={media} {...props} controls={false} />}>
          <Player
            {...props}
            src={url}
            name={name}
            isSeen={isSeen}
            download={media.download ?? download}
            onOpen={show}
          />
        </Suspense>
      </Boundary>
    </span>
  );
}

/** A video with our own controls, wherever one is shown. It stops as its tab goes behind another one. */
export const Video = (props: VideoProps) => (
  <LooseMedia>
    <InPlace {...props} />
  </LooseMedia>
);
