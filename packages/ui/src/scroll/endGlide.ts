import { glide, RESTING } from "#/motion/glide.ts";
import type { Glide } from "#/motion/glide.ts";
import type { Room } from "#/scroll/room.ts";
import type { ScrollPlace } from "#/scroll/scrollPlace.ts";

/** The longest step of a motion, in seconds: after a frame that took longer it goes on from where it was. */
const LONGEST_STEP = 0.034;

interface EndGlideOptions {
  readonly place: ScrollPlace;
  readonly room: Pick<Room, "fit">;
  /** Told when a person scrolls away. */
  readonly onTaken: () => void;
}

/** Goes softly to the end of the content, wherever that is by then: up to it, or back where there is room after it. */
export function makeEndGlide({ place, room, onTaken }: EndGlideOptions) {
  let gliding: Glide = RESTING;
  let isBack = false;
  let frame: number | undefined;
  /** How far it is, and whether that is back. */
  const wayNow = () => {
    const left = place.toContentEnd();
    return { left: Math.abs(left), isTooFar: left < 0 };
  };
  const aim = (left: number, isTooFar: boolean) => {
    gliding = { left, speed: isTooFar === isBack ? gliding.speed : 0 };
    isBack = isTooFar;
  };
  const start = () => {
    let last = performance.now();
    const step = (now: number) => {
      frame = undefined;
      const { left, isTooFar } = wayNow();
      if (place.isPastEnd() || left <= 0) {
        gliding = RESTING;
        return;
      }
      // What was scrolled in the meantime is a person's, of which the event may still come.
      if (place.now() < place.expected() - 0.5 && left >= 1) {
        onTaken();
        return;
      }
      // What came or went since the last step is part of the way, or no longer.
      if (isTooFar !== isBack || Math.abs(left - gliding.left) >= 1) {
        aim(left, isTooFar);
      }
      const seconds = Math.min(LONGEST_STEP, Math.max(0, now - last) / 1000);
      last = now;
      gliding = glide(gliding, seconds);
      const by = left - gliding.left;
      place.move(place.now() + (isBack ? -by : by));
      if (isBack) {
        room.fit(place.now());
      }
      frame = gliding === RESTING ? undefined : window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
  };
  const stop = () => {
    if (frame !== undefined) {
      window.cancelAnimationFrame(frame);
      frame = undefined;
    }
    gliding = RESTING;
  };
  return {
    /** How much of the way to the end it is still to go by itself. */
    left: () => (isBack ? 0 : gliding.left),
    go: () => {
      const { left, isTooFar } = wayNow();
      if (left < 1) {
        stop();
        return;
      }
      aim(left, isTooFar);
      if (frame === undefined) {
        start();
      }
    },
    stop,
  };
}
