import { useLayoutEffect, useRef } from "react";
import type { ReactNode, Ref } from "react";

import { cn } from "#/base/utils.ts";
import type { Size, View } from "#/media/zoom.ts";
import { pictureNamed, wholePicture } from "#/page/pictures.ts";

/** From so many times its size on, one sees its pixels, and not something blurred. */
const PIXELS_FROM = 3;

interface PictureViewProps {
  readonly url: string;
  readonly name: string;
  readonly says: string;
  readonly size: Size | undefined;
  readonly room: Size;
  readonly view: View;
  readonly isCurrent: boolean;
  /** Whether it goes to its size, and is not there at once, as under a finger. */
  readonly isSmooth: boolean;
  readonly picture: Ref<HTMLDivElement> | undefined;
  /** What is drawn in place of the picture. */
  readonly children?: ReactNode;
  readonly onSize: (size: Size) => void;
  readonly onError: () => void;
}

/** A picture in its room. It is laid out in the size that it has, so that it is sharp in each. */
export function PictureView(props: PictureViewProps) {
  const { url, name, says, size, room, view, isCurrent, isSmooth, picture, children, onSize, onError } = props;
  const element = useRef<HTMLImageElement>(null);
  const tell = ({ naturalWidth, naturalHeight }: HTMLImageElement) => {
    // A drawing may not say how large it is.
    onSize(
      naturalWidth === 0 || naturalHeight === 0
        ? { width: Math.max(1, room.width), height: Math.max(1, room.height) }
        : { width: naturalWidth, height: naturalHeight },
    );
  };
  useLayoutEffect(() => {
    // One that the page has already is there before anybody could hear of it.
    if (size === undefined && element.current?.complete === true && element.current.naturalWidth > 0) {
      tell(element.current);
    }
  });

  const width = (size?.width ?? 0) * view.scale;
  const height = (size?.height ?? 0) * view.scale;
  return (
    <div
      ref={picture}
      className={cn(
        "picture-ground absolute overflow-hidden rounded-sm shadow-2xl",
        size === undefined && "invisible",
        isSmooth && "transition-[left,top,width,height] duration-200 ease-out motion-reduce:transition-none",
      )}
      style={{
        left: Math.round((room.width - width) / 2 + view.x),
        top: Math.round((room.height - height) / 2 + view.y),
        width,
        height,
      }}
    >
      {children ?? (
        <img
          ref={element}
          src={url}
          alt={says}
          draggable={false}
          // No other server is told where its picture is shown.
          referrerPolicy="no-referrer"
          {...(isCurrent ? wholePicture(name) : pictureNamed(name))}
          className={cn("size-full max-w-none", view.scale >= PIXELS_FROM && "[image-rendering:pixelated]")}
          onLoad={({ currentTarget }) => {
            tell(currentTarget);
          }}
          onError={onError}
        />
      )}
    </div>
  );
}
