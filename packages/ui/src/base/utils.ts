import { cx } from "class-variance-authority";
import type { CxOptions } from "class-variance-authority";
import { extendTailwindMerge } from "tailwind-merge";

// An extra font size of the theme, which tailwind-merge would take for a color.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["2xs"] } } });

export const cn = (...inputs: CxOptions) => twMerge(cx(inputs));

/** What Base UI takes, but for a `className` by its state: that would be lost where it is put together with others. */
export type Plain<Props> = Omit<Props, "className"> & { className?: string | undefined };
