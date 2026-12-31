import { cn } from "#/base/utils.ts";

const TONES = {
  /** Something new is there. */
  new: "bg-primary",
  /** Somebody waits for the person. */
  asks: "bg-warning",
};

/** On the corner of a button, which is `relative` and says the same in its name. */
export const ButtonDot = ({ tone }: { readonly tone: keyof typeof TONES }) => (
  <span aria-hidden className={cn("absolute end-0.5 top-0.5 size-1.5 rounded-full", TONES[tone])} />
);
