import type { ProviderMark } from "@loft/domain/Provider";
import type { CSSProperties } from "react";

import { cn } from "#/base/utils.ts";
import { DRAWINGS, SERVICES } from "#/marks/drawings.ts";
import { signOf } from "#/marks/makerSign.ts";
import type { Sign } from "#/marks/makerSign.ts";

export interface MarkProps {
  readonly className?: string | undefined;
}

interface LettersProps extends MarkProps, Sign {}

/** For what has no mark of its own. */
export function Letters({ letters, hue, className }: LettersProps) {
  const color: CSSProperties & Record<"--hue", number> = { "--hue": hue };
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      style={color}
      className={cn(
        "size-4 shrink-0 text-[oklch(0.5_0.14_var(--hue))] dark:text-[oklch(0.82_0.11_var(--hue))]",
        className,
      )}
    >
      <rect x="1" y="1" width="22" height="22" rx="6" fill="currentColor" fillOpacity="0.16" />
      <text
        x="12"
        y="12.5"
        textAnchor="middle"
        dominantBaseline="central"
        fill="currentColor"
        fontSize={letters.length === 1 ? 15 : 12}
        fontWeight="700"
      >
        {letters}
      </text>
    </svg>
  );
}

/** One of the marks that come with the app, by its name; two letters for another name. */
export function MakerMark({ vendor, className }: MarkProps & { readonly vendor: string }) {
  const drawing = DRAWINGS.get(vendor) ?? SERVICES.get(vendor);
  return drawing === undefined ? (
    <Letters {...signOf(vendor)} className={className} />
  ) : (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill={drawing.color ?? "currentColor"}
      fillRule="evenodd"
      className={cn("size-4 shrink-0", className)}
    >
      <path d={drawing.path} />
    </svg>
  );
}

interface OwnMarkProps extends MarkProps {
  /** Of the provider, whose letters are taken where nothing else is known. */
  readonly name: string;
  readonly mark: ProviderMark | null;
  readonly usual: string | null;
}

/** How a provider looks: as a person wants it, or else as its service, or else two letters of its name. */
export function LookOf({ name, mark, usual, className }: OwnMarkProps) {
  switch (mark?._tag) {
    case "Letters":
      return <Letters letters={mark.letters} hue={mark.hue} className={className} />;
    case "Picture":
      return (
        <img
          alt=""
          src={`data:image/png;base64,${mark.png}`}
          className={cn("size-4 shrink-0 object-contain", className)}
        />
      );
    case "Drawing":
      return <MakerMark vendor={mark.name} className={className} />;
    case undefined:
      // Its name alone never leads to a drawing: anybody can call a provider as they like.
      return usual === null ? (
        <Letters {...signOf(name)} className={className} />
      ) : (
        <MakerMark vendor={usual} className={className} />
      );
  }
}
