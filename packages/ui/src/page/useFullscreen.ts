import { useEffect, useState } from "react";
import type { RefObject } from "react";

/** An iPhone has no fullscreen for anything but a video, with controls of its own. */
interface MayEnter {
  readonly webkitEnterFullscreen?: () => void;
}

/** What has all of the screen now. An iPhone knows of nothing. */
const fullElement = (): Element | undefined => {
  const { fullscreenElement }: Partial<Document> = document;
  return fullscreenElement ?? undefined;
};
export const isAnythingFull = (): boolean => fullElement() !== undefined;

/** Whether an element has all of the screen, and how it gets there. Where only a video can, the one in it does. */
export function useFullscreen(element: RefObject<HTMLElement | null>, video: RefObject<HTMLVideoElement | null>) {
  const [isFull, setIsFull] = useState(false);
  useEffect(() => {
    const look = () => {
      setIsFull(isAnythingFull() && fullElement() === element.current);
    };
    document.addEventListener("fullscreenchange", look);
    return () => {
      document.removeEventListener("fullscreenchange", look);
    };
  }, [element]);
  const toggleFull = () => {
    const may: Partial<HTMLElement> | null = element.current;
    if (fullElement() === element.current) {
      document.exitFullscreen().catch(() => undefined);
    } else if (may?.requestFullscreen !== undefined) {
      element.current?.requestFullscreen().catch(() => undefined);
    } else {
      // SAFETY: it is this where a browser has it, and the types do not know it.
      (video.current as MayEnter | null)?.webkitEnterFullscreen?.();
    }
  };
  return { isFull, toggleFull };
}
