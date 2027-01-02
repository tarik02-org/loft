import { useEffect, useRef, useState } from "react";

import { joinPlayers } from "#/media/playing.ts";
import { learnFrames, loadedUpTo, NOTHING_YET, stateOf } from "#/media/videoState.ts";

const EVENTS = [
  "play",
  "pause",
  "ended",
  "seeking",
  "seeked",
  "timeupdate",
  "durationchange",
  "loadeddata",
  "ratechange",
  "volumechange",
  "loopchange",
  "progress",
] as const;

/** Follows the video: what is said of it, and the bar, which goes along with each frame. */
export function useVideo() {
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState(NOTHING_YET);

  useEffect(() => {
    const element = video.current;
    if (element === null) {
      return undefined;
    }
    let frame = 0;
    const draw = () => {
      const { currentTime, duration } = element;
      const length = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
      bar.current?.style.setProperty("--played", String(currentTime / length));
      bar.current?.style.setProperty("--loaded", String(loadedUpTo(element) / length));
    };
    const go = () => {
      draw();
      frame = element.paused ? 0 : window.requestAnimationFrame(go);
    };
    const look = () => {
      setState((before) => stateOf(element, before));
      if (frame === 0) {
        go();
      }
    };
    for (const name of EVENTS) {
      element.addEventListener(name, look);
    }
    const leave = joinPlayers(element);
    const unlearn = learnFrames(element);
    look();
    return () => {
      unlearn();
      leave();
      window.cancelAnimationFrame(frame);
      for (const name of EVENTS) {
        element.removeEventListener(name, look);
      }
    };
  }, []);

  /** What is pressed does something only once the element is there. */
  const on = (act: (video: HTMLVideoElement) => void) => () => {
    if (video.current !== null) {
      act(video.current);
    }
  };
  return { video, bar, state, on };
}
