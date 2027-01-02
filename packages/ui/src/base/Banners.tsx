import { FoldChevron } from "#/motion/FoldChevron.tsx";
import { Button } from "#/base/button.tsx";
import { Fold } from "#/motion/Fold.tsx";
import { CopyButton } from "#/base/parts.tsx";
import { onResize } from "#/page/onResize.ts";
import { cn } from "#/base/utils.ts";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { ReactNode } from "react";

type BannerTone = "plain" | "info" | "warning" | "error";

/** Something that a person has to know or decide before they write on. */
export interface Banner {
  readonly id: string;
  readonly tone: BannerTone;
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail?: string | undefined;
  /** All there is to it, shown on demand, where the detail says it in short. */
  readonly whole?: string | undefined;
  /** Whether it is what somebody else said, which one may want to pass on. */
  readonly isQuoted?: boolean;
  /** Set for what has happened while the person was here, so that it is read out: at once, or in its turn. */
  readonly role?: "alert" | "status" | undefined;
  readonly actions?: ReactNode;
  /** Small buttons that belong to the text: they stay beside it where the actions have a row of their own. */
  readonly marks?: ReactNode;
  readonly dismiss?: { readonly label: string; readonly run: () => void } | undefined;
  /** Set for one that leads elsewhere: all of it is pressed for that, so it stays one line and has no other actions. */
  readonly leads?: { readonly note?: string | undefined; readonly run: () => void } | undefined;
}

/** Its lower end lies under the card below it, whose corners are round, and is not drawn there: both let through what is behind. */
const CARD =
  "relative isolate mx-auto -mb-[calc(1rem+1px)] w-[calc(100%-2.75rem)] min-w-0 px-1 pt-1.25 pb-[calc(1.3125rem+1px)] text-xs/4 [--cut:1lh] @max-[32rem]/composer:[--cut:2lh] before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:bottom-4 before:-z-1 before:border-x before:bg-card/(--glass-opacity) before:bg-linear-to-b before:glass";
const TONES: Readonly<Record<BannerTone, string>> = {
  plain: "before:border-edge",
  info: "before:border-info/28 before:from-info/7 before:to-info/7",
  warning: "before:border-warning/34 before:from-warning/10 before:to-warning/10",
  error: "before:border-error/32 before:from-error/8 before:to-error/8",
};
const WHOLE =
  "max-h-[min(16rem,30cqh)] overflow-y-auto overscroll-y-contain wrap-anywhere whitespace-pre-wrap select-text";
const ICONS: Readonly<Record<BannerTone, string>> = {
  plain: "text-muted-foreground",
  info: "text-info-foreground",
  warning: "text-warning-foreground",
  error: "text-error-foreground",
};

/** The IDs there are now, and those of before that are gone, each after the one that it stood after. */
function withGone(before: ReadonlyArray<string>, now: ReadonlyArray<string>): ReadonlyArray<string> {
  const all = [...now];
  for (const [index, id] of before.entries()) {
    if (!now.includes(id)) {
      all.splice(index === 0 ? 0 : all.indexOf(before[index - 1] ?? "") + 1, 0, id);
    }
  }
  return all;
}

/** Above the message field, each tucked under the one below it. Their order is that of `banners`. */
export function Banners({ banners }: { readonly banners: ReadonlyArray<Banner> }) {
  const ids = banners.map(({ id }) => id);
  const [first] = useState(ids);
  const [places, setPlaces] = useState(ids);
  const next = withGone(places, ids);
  if (next.join("\n") !== places.join("\n")) {
    setPlaces([...next]);
  }
  return next.map((id) => {
    const index = ids.indexOf(id);
    const banner = banners[index];
    return (
      <Fold
        key={id}
        open={banner !== undefined}
        arrives={!first.includes(id)}
        // Its height is without what of the card lies under the next one.
        className="flow-root"
      >
        {banner !== undefined &&
          (banner.leads === undefined ? (
            <Card banner={banner} isFirst={index === 0} />
          ) : (
            <LeadingCard banner={banner} leads={banner.leads} isFirst={index === 0} />
          ))}
      </Fold>
    );
  });
}

const edgeOf = (tone: BannerTone, isFirst: boolean) =>
  cn(CARD, isFirst ? "before:rounded-t-2xl before:border-t" : "before:border-t-0", TONES[tone]);

interface LeadingCardProps {
  readonly banner: Banner;
  readonly leads: NonNullable<Banner["leads"]>;
  readonly isFirst: boolean;
}

function LeadingCard({ banner: { tone, icon, title, detail }, leads: { note, run }, isFirst }: LeadingCardProps) {
  return (
    <div className={edgeOf(tone, isFirst)}>
      <button
        type="button"
        className="flex h-7 w-full cursor-pointer items-center gap-x-1 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-6 pointer-coarse:h-9"
        onClick={run}
      >
        <span aria-hidden className={cn("flex w-7 flex-none justify-center sm:w-6 [&_svg]:size-3.5", ICONS[tone])}>
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 gap-x-2">
          <span className="max-w-full shrink-0 truncate font-medium text-foreground">{title}</span>
          {detail !== undefined && <span className="min-w-0 truncate text-muted-foreground">{detail}</span>}
        </span>
        {note !== undefined && <span className="max-w-1/3 flex-none truncate text-muted-foreground">{note}</span>}
        <ChevronDownIcon aria-hidden className="mx-1.5 size-3.5 flex-none text-icon-muted" />
      </button>
    </div>
  );
}

function Card({
  banner: { tone, icon, title, detail, whole = detail, isQuoted = false, role, actions, marks, dismiss },
  isFirst,
}: {
  readonly banner: Banner;
  readonly isFirst: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);
  // A ref: React lets go of the element and hands it over again for another one.
  const measure = useMemo(() => measuring(setIsCut), []);
  const opened = useId();
  const canOpen = isCut || isOpen || whole !== detail;
  const isCopied = isQuoted && whole !== undefined;
  return (
    <div role={role} className={edgeOf(tone, isFirst)}>
      <div className={cn("flex min-w-0 items-start gap-x-1", dismiss !== undefined && "closes-left:ps-7")}>
        <span
          aria-hidden
          className={cn(
            "flex h-7 w-7 flex-none items-center justify-center sm:h-6 sm:w-6 [&_svg]:size-3.5",
            ICONS[tone],
          )}
        >
          {icon}
        </span>
        <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-0.5 sm:min-h-6">
          <div
            // Its place is the same with one line beside the title and with many.
            className="flex min-w-0 grow basis-40 items-baseline gap-x-2 @max-[32rem]/composer:contents @min-[32rem]/composer:py-1.5 sm:@min-[32rem]/composer:py-1"
          >
            <span
              className={cn(
                "max-w-full shrink-0 font-medium text-foreground @max-[32rem]/composer:grow @max-[32rem]/composer:wrap-anywhere @max-[32rem]/composer:whitespace-normal",
                // As much as three marks leave, so that the text begins below.
                whole === undefined
                  ? "@max-[32rem]/composer:basis-40"
                  : "@max-[32rem]/composer:basis-[calc(100%---spacing(24))]",
              )}
            >
              {title}
            </span>
            {whole !== undefined && (
              <div
                id={opened}
                className="w-full min-w-0 text-muted-foreground @max-[32rem]/composer:order-1 @max-[32rem]/composer:grow @max-[32rem]/composer:basis-40"
              >
                {detail !== undefined && (
                  <Fold open={isOpen} folded="var(--cut)">
                    <div
                      // Another text is measured anew.
                      key={detail}
                      ref={measure}
                      className={cn(
                        WHOLE,
                        "in-data-[fold=folded]:truncate @max-[32rem]/composer:in-data-[fold=folded]:line-clamp-2 @max-[32rem]/composer:in-data-[fold=folded]:whitespace-normal",
                      )}
                    >
                      {detail}
                    </div>
                  </Fold>
                )}
                {whole !== detail && (
                  <Fold open={isOpen}>
                    <p className={cn(WHOLE, "pt-1")}>{whole}</p>
                  </Fold>
                )}
              </div>
            )}
          </div>
          <span
            className={cn(
              "ms-auto flex max-w-full flex-none flex-wrap items-center justify-end gap-1 @max-[32rem]/composer:contents",
              canOpen && "self-start",
            )}
          >
            <span
              // A finger reaches a button from around it, and no row takes what is meant for the one above.
              className="order-1 ms-auto contents flex-wrap justify-end gap-1 empty:hidden @max-[32rem]/composer:flex pointer-coarse:mt-2 pointer-coarse:gap-y-2"
            >
              {actions}
            </span>
            <span
              className={cn(
                "contents gap-1 empty:hidden @max-[32rem]/composer:flex",
                // No higher than the title, and beside its first line.
                whole !== undefined && "-mt-1 -mb-0.5 self-start",
              )}
            >
              {marks}
              {isCopied && canOpen && <CopyButton text={whole} label="Copy" size="icon-xs" />}
              {canOpen && (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-expanded={isOpen}
                  aria-controls={opened}
                  aria-label={isOpen ? "Show less" : "Show all"}
                  title={isOpen ? "Show less" : "Show all"}
                  onClick={() => {
                    setIsOpen(!isOpen);
                  }}
                >
                  {/* It stands over the message field, and grows upwards. */}
                  <FoldChevron isOpen={!isOpen} points="down" className="size-3.5" />
                </Button>
              )}
              {dismiss !== undefined && (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  className="closes-left:absolute closes-left:start-1 closes-left:top-1.25"
                  aria-label={dismiss.label}
                  title={dismiss.label}
                  onClick={dismiss.run}
                >
                  <XIcon className="size-3.5" />
                </Button>
              )}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

/** Tells of a text while it is folded whether it does not fit, or has more lines than are shown. */
const measuring = (tell: (isCut: boolean) => void) => (element: HTMLElement | null) => {
  if (element === null) {
    return undefined;
  }
  const measure = () => {
    if (element.closest("[data-fold]")?.getAttribute("data-fold") !== "folded") {
      return;
    }
    tell(element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight + 1);
  };
  measure();
  return onResize([element], measure);
};
