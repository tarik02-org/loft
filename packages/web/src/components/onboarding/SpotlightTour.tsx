import { Button } from "@loft/ui/button";
import { useIsPhone } from "@loft/ui/useIsPhone";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { TourStep } from "#/components/onboarding/state.ts";

interface CutoutRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

interface SpotlightTourProps {
  readonly step: TourStep;
  readonly index: number;
  readonly total: number;
  readonly onBack: () => void;
  readonly onNext: () => void;
  readonly inSettings: boolean;
  readonly onSkip: () => void;
}

const PAD = 6;
const POPOVER_WIDTH = 320;
const VIEWPORT_MARGIN = 12;
const POPOVER_GAP = 14;

const covered = (inSettings: boolean) => {
  const dialogs = document.querySelectorAll('[data-slot="dialog-popup"]');
  return (
    dialogs.length > (inSettings ? 1 : 0) ||
    document.querySelector(
      '[data-nested-dialog-open], [role="menu"], [role="listbox"], [data-slot="popover-popup"]',
    ) !== null
  );
};

const clampRect = (target: HTMLElement): CutoutRect | null => {
  if (!target.checkVisibility()) {
    return null;
  }
  const rect = target.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) {
    return null;
  }
  let top = rect.top - PAD;
  let left = rect.left - PAD;
  let right = rect.right + PAD;
  let bottom = rect.bottom + PAD;

  // Keep the cutout inside the visible scroll viewport of Settings if the target lives there.
  const scroller = target.closest<HTMLElement>('[data-anchor="settings"]');
  if (scroller !== null) {
    const bounds = scroller.getBoundingClientRect();
    top = Math.max(top, bounds.top + 2);
    bottom = Math.min(bottom, bounds.bottom - 2);
    left = Math.max(left, bounds.left + 2);
    right = Math.min(right, bounds.right - 2);
  }

  top = Math.max(4, top);
  left = Math.max(4, left);
  right = Math.min(window.innerWidth - 4, right);
  bottom = Math.min(window.innerHeight - 4, bottom);

  const width = right - left;
  const height = bottom - top;
  return width > 8 && height > 8 ? { top, left, width, height } : null;
};

const sameRect = (a: CutoutRect | null, b: CutoutRect | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5);

export function SpotlightTour({ step, index, total, inSettings, onBack, onNext, onSkip }: SpotlightTourProps) {
  const isPhone = useIsPhone();
  const [rect, setRect] = useState<CutoutRect | null>(null);
  const [yielded, setYielded] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [popoverHeight, setPopoverHeight] = useState(176);
  useLayoutEffect(() => {
    let target: HTMLElement | null = null;
    let pending = 0;
    const schedule = () => {
      if (!pending) {
        pending = requestAnimationFrame(measure);
      }
    };
    const resize = new ResizeObserver(schedule);
    function measure() {
      pending = 0;
      const hidden = covered(inSettings);
      setYielded(hidden);
      if (hidden) {
        return;
      }
      const height = popoverRef.current?.offsetHeight;
      if (height !== undefined && height > 0) {
        setPopoverHeight(height);
      }
      const found = document.querySelector<HTMLElement>(step.selector);
      if (found !== target) {
        if (target !== null) {
          resize.unobserve(target);
        }
        target = found;
        if (target !== null) {
          resize.observe(target);
          target.scrollIntoView({ block: "nearest" });
        }
      }
      const next = target === null ? null : clampRect(target);
      setRect((current) => (sameRect(current, next) ? current : next));
    }
    measure();
    resize.observe(document.documentElement);
    const changes = new MutationObserver(schedule);
    changes.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-nested-dialog-open", "class", "style"],
    });
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("transitionend", schedule, true);
    return () => {
      cancelAnimationFrame(pending);
      resize.disconnect();
      changes.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("transitionend", schedule, true);
    };
  }, [inSettings, step.selector]);

  // Escape skips the tour cleanly unless another dialog is currently open on top.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || covered(inSettings) || event.isComposing) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onSkip();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [inSettings, onSkip]);

  if (yielded) {
    return null;
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isLast = index === total - 1;

  const inline = isPhone && step.id === "composer";
  const popoverStyle = (() => {
    if (inline) {
      return {};
    }
    if (isPhone || rect === null) {
      return { bottom: "calc(var(--safe-bottom, 0px) + 12px)", left: VIEWPORT_MARGIN, right: VIEWPORT_MARGIN };
    }

    const width = Math.min(POPOVER_WIDTH, vw - VIEWPORT_MARGIN * 2);
    let top: number;
    let left: number;

    if (step.id === "composer" && rect.top - popoverHeight - POPOVER_GAP >= VIEWPORT_MARGIN) {
      top = rect.top - popoverHeight - POPOVER_GAP;
      left = rect.left + rect.width / 2 - width / 2;
    } else if (rect.top + rect.height + popoverHeight + POPOVER_GAP <= vh - VIEWPORT_MARGIN) {
      // Below the spotlighted section keeps SettingsNav visible on the left.
      top = rect.top + rect.height + POPOVER_GAP;
      left = rect.left + rect.width - width;
    } else if (rect.left + rect.width + width + POPOVER_GAP <= vw - VIEWPORT_MARGIN) {
      top = rect.top;
      left = rect.left + rect.width + POPOVER_GAP;
    } else if (rect.left - width - POPOVER_GAP >= VIEWPORT_MARGIN) {
      top = rect.top;
      left = rect.left - width - POPOVER_GAP;
    } else {
      top =
        rect.top >= popoverHeight + POPOVER_GAP
          ? rect.top - popoverHeight - POPOVER_GAP
          : vh - popoverHeight - VIEWPORT_MARGIN;
      left = rect.left + rect.width - width;
    }

    return {
      top: Math.max(VIEWPORT_MARGIN, Math.min(vh - popoverHeight - VIEWPORT_MARGIN, top)),
      left: Math.max(VIEWPORT_MARGIN, Math.min(vw - width - VIEWPORT_MARGIN, left)),
      width,
    };
  })();

  const scrimClass = "pointer-events-none fixed bg-black/48 dark:bg-black/62";

  return (
    <div
      data-onboarding-tour=""
      className={
        inline
          ? "pointer-events-none z-[115] mx-3 my-2 min-h-0 shrink-0"
          : "pointer-events-none fixed inset-0 z-[115] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
      }
    >
      {rect !== null && (
        <>
          {/* 4-panel scrim leaves the highlighted target completely interactive through the cutout. */}
          <div
            aria-hidden
            className={scrimClass}
            style={{ top: 0, left: 0, width: vw, height: Math.max(0, rect.top) }}
          />
          <div
            aria-hidden
            className={scrimClass}
            style={{
              top: rect.top + rect.height,
              left: 0,
              width: vw,
              height: Math.max(0, vh - (rect.top + rect.height)),
            }}
          />
          <div
            aria-hidden
            className={scrimClass}
            style={{ top: rect.top, left: 0, width: Math.max(0, rect.left), height: rect.height }}
          />
          <div
            aria-hidden
            className={scrimClass}
            style={{
              top: rect.top,
              left: rect.left + rect.width,
              width: Math.max(0, vw - (rect.left + rect.width)),
              height: rect.height,
            }}
          />
          <div
            aria-hidden
            data-onboarding-ring=""
            className="pointer-events-none fixed rounded-xl border-2 border-primary shadow-[0_0_0_4px_color-mix(in_oklch,var(--primary)_24%,transparent)]"
            style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
          />
        </>
      )}

      <div
        ref={popoverRef}
        role="dialog"
        aria-label={`Guided setup: ${step.title}`}
        data-onboarding-popover=""
        className={`pointer-events-auto ${inline ? "relative max-h-[35svh]" : "fixed max-h-[60svh]"} overflow-y-auto flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 text-foreground shadow-xl motion-safe:animate-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-200`}
        style={popoverStyle}
      >
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            Step {index + 1} of {total}
            {step.optional === true ? " · Optional" : ""}
          </span>
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="ghost" onClick={onSkip}>
              Skip tour
            </Button>
          </div>
        </div>

        <div className="space-y-1">
          <h3 className="text-sm font-semibold tracking-tight text-foreground">{step.title}</h3>
          <p className="text-xs leading-relaxed text-muted-foreground">{step.body}</p>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
          <Button size="xs" variant="ghost" onClick={onBack}>
            {index === 0 ? "Plugins" : "Back"}
          </Button>
          <Button size="xs" onClick={onNext}>
            {isLast ? "Done" : "Next"}
          </Button>
        </div>
      </div>
    </div>
  );
}
