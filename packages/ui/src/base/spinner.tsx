import { LoaderCircleIcon } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "#/base/utils.ts";

// No default size: inside a Button the parent's svg rule sizes the glyph.
const glyphVariants = cva("", {
  variants: {
    size: {
      xs: "size-3",
      sm: "size-3.5",
      md: "size-4",
      lg: "size-5",
    },
    tone: {
      current: "",
      muted: "text-muted-foreground",
    },
  },
  defaultVariants: { tone: "current" },
});

/**
 * It is not the glyph that turns, but what is around it: Chromium turns no `<svg>` by the graphics card, and works out
 * and layers the page again for each frame of it, for as long as an agent works.
 */
function Spinner({
  className,
  size,
  tone,
  ...props
}: Omit<React.ComponentPropsWithoutRef<"span">, "children"> & VariantProps<typeof glyphVariants>) {
  return (
    <span
      aria-label="Loading"
      className={cn("block size-fit motion-safe:animate-spin", className)}
      role="status"
      {...props}
    >
      <LoaderCircleIcon className={glyphVariants({ size, tone })} />
    </span>
  );
}

export { Spinner };
