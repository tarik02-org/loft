import { cn } from "@loft/ui/utils";
import { BotIcon } from "lucide-react";
import type { ComponentType } from "react";

type Mark = ComponentType<{ readonly className?: string }>;

const initialsOf = (name: string): string =>
  name
    .split(/[\s._-]+/)
    .flatMap((word) => word.match(/^./u) ?? [])
    .slice(0, 2)
    .join("")
    .toUpperCase();
/** One of the colors for each name, and always the same. */
const hueOf = (name: string): number => {
  let sum = 0;
  for (const sign of name) {
    sum += sign.codePointAt(0) ?? 0;
  }
  return (sum * 37) % 360;
};

interface PersonMarkProps {
  readonly name: string;
  readonly isBot: boolean;
  readonly className?: string;
}

/** Stands for somebody, as large as an icon unless it is said otherwise. */
export const PersonMark = ({ name, isBot, className }: PersonMarkProps) =>
  isBot ? (
    <BotIcon aria-hidden className={cn("size-5 shrink-0 text-muted-foreground", className)} />
  ) : (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[.5rem] leading-none font-semibold select-none",
        className,
        // Whatever it stands in, it has a color of its own behind it.
        "text-white",
      )}
      style={{ backgroundColor: `oklch(50% 0.1 ${hueOf(name)})` }}
    >
      {initialsOf(name)}
    </span>
  );

const marks = new Map<string, Mark>();
/** The same as a component of its own, for who draws it by themselves. It is one for a name, so nothing is drawn anew. */
export function markOf(name: string, isBot: boolean): Mark {
  const key = `${isBot} ${name}`;
  const known = marks.get(key);
  if (known !== undefined) {
    return known;
  }
  const made: Mark = ({ className }) => (
    <PersonMark name={name} isBot={isBot} {...(className === undefined ? {} : { className })} />
  );
  marks.set(key, made);
  return made;
}
