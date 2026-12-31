import { OpenThreads } from "@loft/client/thread/OpenThreads";
import { useFork } from "@loft/plugin/client/effects";
import { useService } from "@loft/plugin/host/services";
import { makeHovering } from "@loft/client/finding/hovering";
import { useCardOfProject, useThreadCard } from "@loft/client/finding/threadCard";
import { useThread } from "@loft/client/queries/broughtThreads";
import { useOfProjects } from "@loft/client/queries/lists";
import type { Project } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { CARDED, cardOf } from "@loft/ui/carded";
import { cn } from "@loft/ui/utils";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";

import { lookAhead } from "#/dock/lookAhead.ts";
import { PARTS } from "#/components/cards/CardFrame.tsx";
import type { Unfolding } from "#/components/cards/CardFrame.tsx";
import { placeOf } from "#/components/cards/cardPlace.ts";
import { ProjectCard } from "#/components/cards/ProjectCard.tsx";
import { ThreadCard } from "#/components/cards/ThreadCard.tsx";

interface Thing {
  readonly kind: "project" | "thread";
  readonly id: string;
  readonly element: Element;
}

const CARD = "[data-hover-card]";
const DIALOG = "[role=dialog]";
/** What a row is in, beside which its card stands. */
const LIST = `[data-app-sidebar], ${DIALOG}`;
const PRESSED = "a[href], button:not(:disabled)";

const thingAt = (target: EventTarget | null): Thing | undefined => {
  const element = target instanceof Element ? target.closest(CARDED) : null;
  const of = element === null ? undefined : cardOf(element);
  return element === null || of === undefined ? undefined : { ...of, element };
};
const isInCard = (target: EventTarget | null) => target instanceof Element && target.closest(CARD) !== null;
/** In a dialog nothing outside of it can be pressed, so its card only says something. */
const isStillAt = ({ element }: Thing) => element.closest(DIALOG) !== null;
/** Where it is now: a list may have drawn it anew. */
const elementOf = ({ kind, id, element }: Thing): Element | undefined =>
  element.isConnected
    ? element
    : [...document.querySelectorAll(`[data-app-sidebar] ${CARDED}`)].find((one) => {
        const of = cardOf(one);
        return of?.kind === kind && of.id === id;
      });
/** Whether somebody can read there what it is called. */
const isNamedIn = (element: Element, name: string): boolean => {
  const saying = [element, ...element.querySelectorAll("*")].filter((one) => one.textContent.trim() === name.trim());
  return saying.length > 0 && saying.every((one) => one.scrollWidth <= one.clientWidth + 1);
};

const hovering = makeHovering<Thing>({
  isSame: (one, other) => one.kind === other.kind && one.id === other.id,
  card: () => document.querySelector(`${CARD}[data-beside]`)?.getBoundingClientRect(),
});

/** The one card for all threads and projects that somebody can point at: it goes along with them from one to the next. */
export function HoverCards() {
  const { open, coming } = useStore(hovering.store);
  useFollowing();
  return (
    <>
      {coming?.kind === "thread" && <Coming key={coming.id} threadId={ThreadId.make(coming.id)} />}
      {coming?.kind === "project" && <ComingProject key={coming.id} id={coming.id} />}
      {open !== undefined && <Card {...open} />}
    </>
  );
}

/** Asks for what the card needs before it is there, and for the thread, which may be opened next. */
function Coming({ threadId }: { readonly threadId: ThreadId }) {
  useThreadCard(threadId);
  const threads = useService(OpenThreads);
  useFork(() => lookAhead(threads, threadId), [threads, threadId]);
  return null;
}

/** The same for a project, whose card says what its leading thread is at. */
function ComingProject({ id }: { readonly id: string }) {
  const project = useOfProjects((all) => all.find((one) => one.id === id));
  return project !== undefined && <Leading project={project} />;
}
function Leading({ project }: { readonly project: Project }) {
  useThreadCard(useCardOfProject(project).lead?.thread.id);
  return null;
}

/** Says where the pointer and the keyboard are, for as long as the app is there. */
function useFollowing() {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const { open } = hovering.store.getState();
    if (open === undefined || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    const { target, key } = event;
    const element = elementOf(open.thing);
    const back = element?.matches(PRESSED) === true ? element : element?.querySelector(PRESSED);
    const goBack = () => {
      if (back instanceof HTMLElement) {
        back.focus({ preventScroll: true });
      }
    };
    const isInside = isInCard(target);
    const isOnThing = target instanceof Node && element?.contains(target) === true;
    const take = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (key === "Escape") {
      if (!isStillAt(open.thing)) {
        take();
      }
      if (isInside) {
        goBack();
      }
      hovering.dismiss();
    } else if (key === " " && (isOnThing || target === document.body || isInside)) {
      if (!(target instanceof HTMLButtonElement)) {
        take();
        hovering.unfold(!open.isUnfolded);
      }
    } else if (key === "ArrowRight" && isOnThing) {
      const first = document.querySelector<HTMLElement>(`${CARD} :is(${PRESSED})`);
      if (first !== null) {
        take();
        first.focus({ preventScroll: true });
      }
    } else if (isInside && (key.startsWith("Arrow") || key === "Tab")) {
      const all = [...document.querySelectorAll<HTMLElement>(`${CARD} :is(${PRESSED})`)];
      const step = key === "ArrowRight" || key === "ArrowDown" || (key === "Tab" && !event.shiftKey) ? 1 : -1;
      const next = all[all.findIndex((one) => one === target) + step];
      take();
      if (next === undefined) {
        goBack();
      } else {
        next.focus({ preventScroll: true });
      }
    }
  });
  useEffect(() => {
    const away = { x: 0, y: 0 };
    /** Whether a person goes from one thing to the next. A focus that comes back as something closed asks for nothing. */
    let isTabbing = false;
    const onKey = ({ key }: KeyboardEvent) => {
      isTabbing = key === "Tab" || key.startsWith("Arrow");
    };
    const onMove = ({ target, pointerType, buttons, clientX: x, clientY: y }: PointerEvent) => {
      if (pointerType === "touch") {
        return;
      }
      if (isInCard(target)) {
        hovering.enter();
      } else {
        hovering.point(buttons === 0 ? thingAt(target) : undefined, { x, y });
      }
    };
    const onLeave = () => {
      hovering.point(undefined, away);
    };
    const onDown = ({ target }: Event) => {
      isTabbing = false;
      if (!isInCard(target)) {
        hovering.dismiss();
      }
    };
    const onScroll = ({ target }: Event) => {
      const { open, coming } = hovering.store.getState();
      const element = (open?.thing ?? coming)?.element;
      if (element !== undefined && target instanceof Node && target.contains(element)) {
        hovering.dismiss();
      }
    };
    const onFocus = ({ target }: FocusEvent) => {
      if (target instanceof Element && !isInCard(target)) {
        hovering.focus(isTabbing ? thingAt(target) : undefined);
      }
    };
    const onResize = () => {
      hovering.dismiss();
    };
    const capture = { capture: true, passive: true };
    document.addEventListener("pointermove", onMove, capture);
    document.documentElement.addEventListener("pointerleave", onLeave);
    document.addEventListener("pointerdown", onDown, capture);
    document.addEventListener("scroll", onScroll, capture);
    document.addEventListener("focusin", onFocus);
    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointermove", onMove, capture);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("pointerdown", onDown, capture);
      document.removeEventListener("scroll", onScroll, capture);
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("resize", onResize);
      hovering.dismiss();
    };
  }, []);
}

type CardProps = NonNullable<ReturnType<(typeof hovering)["store"]["getState"]>["open"]>;

function Card({ thing, goesAlong, isUnfolded }: CardProps) {
  const { kind, id } = thing;
  const { thread } = useThread(kind === "thread" ? id : undefined);
  const project = useOfProjects((all) => (kind === "project" ? all.find((one) => one.id === id) : undefined));
  const box = useRef<HTMLDivElement>(null);
  const partOf = (part: keyof typeof PARTS) => box.current?.querySelector<HTMLElement>(`[${PARTS[part]}]`) ?? null;
  const [isUp, setIsUp] = useState(false);
  const name = thread?.title ?? project?.name;
  const isTitled = name !== undefined && !isNamedIn(thing.element, name);

  const put = useEffectEvent(() => {
    const element = elementOf(thing);
    const rest = partOf("rest");
    if (box.current === null || rest === null || element === undefined) {
      hovering.dismiss();
      return;
    }
    const counting = partOf("counting")?.offsetHeight ?? 0;
    const place = placeOf(
      element.getBoundingClientRect(),
      element.closest(LIST)?.getBoundingClientRect(),
      {
        width: box.current.offsetWidth,
        height: rest.offsetHeight + counting + 2,
        facts: Math.max(0, (partOf("facts")?.offsetHeight ?? 0) - counting),
      },
      { width: window.innerWidth, height: window.innerHeight },
    );
    box.current.hidden = place === undefined;
    if (place !== undefined) {
      box.current.style.translate = `${Math.round(place.left)}px ${place.isUp ? `calc(${Math.round(place.edge)}px - 100%)` : `${Math.round(place.edge)}px`}`;
      setIsUp(place.isUp);
    }
  });
  useLayoutEffect(() => {
    put();
    const sizes = new ResizeObserver(() => {
      put();
    });
    for (const part of box.current?.querySelectorAll(`[${PARTS.rest}], [${PARTS.counting}], [${PARTS.facts}]`) ?? []) {
      sizes.observe(part);
    }
    return () => {
      sizes.disconnect();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- of each thing it is drawn anew
  }, [kind, id]);
  // It looks as pointed at also while the pointer is in the card.
  useLayoutEffect(() => {
    const { element } = thing;
    element.setAttribute("data-carded", "");
    return () => {
      element.removeAttribute("data-carded");
    };
  }, [thing]);

  if (name === undefined) {
    return null;
  }
  const isStill = isStillAt(thing);
  const unfolding: Unfolding = {
    isUnfolded: isUnfolded && !isStill,
    isUp,
    unfold: isStill ? undefined : hovering.unfold,
  };
  const props = { isTitled, isStill, unfolding, onDone: hovering.dismiss };
  return createPortal(
    <div
      ref={box}
      data-hover-card=""
      data-beside={thing.element.closest(LIST) === null || isStill ? undefined : ""}
      // Tooltips of what is behind it stay silent.
      data-slot="popover-popup"
      data-open=""
      role="group"
      aria-label={name}
      className={cn(
        "glass-popup fixed isolate top-0 left-0 z-[130] w-96 max-w-[calc(100vw-1rem)] rounded-lg text-popover-foreground opacity-100 shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] duration-100 [-webkit-app-region:no-drag] dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)] starting:opacity-0 motion-reduce:transition-none",
        goesAlong ? "transition-[translate,opacity]" : "transition-opacity",
        isStill && "pointer-events-none",
      )}
    >
      {thread !== undefined ? (
        <ThreadCard key={thread.id} thread={thread} {...props} />
      ) : (
        project !== undefined && <ProjectCard key={project.id} project={project} {...props} />
      )}
    </div>,
    document.body,
  );
}
