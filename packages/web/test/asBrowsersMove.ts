/** Refuses what browsers refuse of a motion. The page of a test moves nothing, and would take anything. */
export function refuseNoMotion({ duration, easing }: KeyframeAnimationOptions): void {
  if (!(Number(duration) >= 0)) {
    throw new TypeError("duration must be non-negative or auto");
  }
  if (easing === "") {
    throw new TypeError("'' is not a valid value for easing");
  }
}
