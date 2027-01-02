import {
  EllipsisIcon,
  Maximize2Icon,
  MaximizeIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  RepeatIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactNode, Ref } from "react";

import { Button } from "#/base/button.tsx";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "#/base/menu.tsx";
import { cn } from "#/base/utils.ts";
import { joinPlayers } from "#/media/playing.ts";
import {
  goTo,
  learnFrames,
  loadedUpTo,
  NOTHING_YET,
  pressKey,
  sayTime,
  setVolume,
  SPEEDS,
  stateOf,
  stepFrame,
  toggle,
} from "#/media/videoState.ts";

/** How long the controls stay over a video that plays, in milliseconds. */
const STAYS = 2200;
/** On the controls, where a finger does not turn the page. */
export const CONTROLS = "data-video-controls";

export interface PlayerHandle {
  readonly toggle: () => void;
}

export interface VideoPlayerProps {
  readonly src: string;
  readonly name: string;
  /** Whether a person sees it: it stops where they have gone elsewhere. */
  readonly isSeen?: boolean;
  /** Whether it has all the room there is, and not only a place in a text. */
  readonly isLarge?: boolean;
  readonly className?: string | undefined;
  readonly download?: (() => void) | undefined;
  /** Opens it large, where it is small. */
  readonly onOpen?: (() => void) | undefined;
  readonly onError?: (() => void) | undefined;
  readonly ref?: Ref<PlayerHandle>;
}

/** An iPhone has no fullscreen for anything but a video, with controls of its own. */
interface MayEnter {
  readonly webkitEnterFullscreen?: () => void;
}

const EVENTS = [
  "play",
  "pause",
  "ended",
  "seeking",
  "seeked",
  "timeupdate",
  "durationchange",
  "loadeddata",
  "ratechange",
  "volumechange",
  "loopchange",
  "progress",
] as const;

/** Follows the video: what is said of it, and the bar, which goes along with each frame. */
function useVideo() {
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState(NOTHING_YET);

  useEffect(() => {
    const element = video.current;
    if (element === null) {
      return undefined;
    }
    let frame = 0;
    const draw = () => {
      const { currentTime, duration } = element;
      const length = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
      bar.current?.style.setProperty("--played", String(currentTime / length));
      bar.current?.style.setProperty("--loaded", String(loadedUpTo(element) / length));
    };
    const go = () => {
      draw();
      frame = element.paused ? 0 : window.requestAnimationFrame(go);
    };
    const look = () => {
      setState((before) => stateOf(element, before));
      if (frame === 0) {
        go();
      }
    };
    for (const name of EVENTS) {
      element.addEventListener(name, look);
    }
    const leave = joinPlayers(element);
    const unlearn = learnFrames(element);
    look();
    return () => {
      unlearn();
      leave();
      window.cancelAnimationFrame(frame);
      for (const name of EVENTS) {
        element.removeEventListener(name, look);
      }
    };
  }, []);

  /** What is pressed does something only once the element is there. */
  const on = (act: (video: HTMLVideoElement) => void) => () => {
    if (video.current !== null) {
      act(video.current);
    }
  };
  return { video, bar, state, on };
}

/** Whether the player has all of the screen, and how it gets there. */
function useFullscreen(
  frame: { readonly current: HTMLSpanElement | null },
  video: { readonly current: HTMLVideoElement | null },
) {
  const [isFull, setIsFull] = useState(false);
  useEffect(() => {
    const look = () => {
      setIsFull(document.fullscreenElement !== null && document.fullscreenElement === frame.current);
    };
    document.addEventListener("fullscreenchange", look);
    return () => {
      document.removeEventListener("fullscreenchange", look);
    };
  }, [frame]);
  const toggleFull = () => {
    const element: Partial<HTMLSpanElement> | null = frame.current;
    if (document.fullscreenElement === frame.current) {
      document.exitFullscreen().catch(() => undefined);
    } else if (element?.requestFullscreen !== undefined) {
      frame.current?.requestFullscreen().catch(() => undefined);
    } else {
      // SAFETY: it is this where a browser has it, and the types do not know it.
      (video.current as MayEnter | null)?.webkitEnterFullscreen?.();
    }
  };
  return { isFull, toggleFull };
}

/** Whether the controls are in sight: always but while it plays and nobody touches it. */
function useAwake() {
  const [isAwake, setIsAwake] = useState(false);
  const timer = useRef<number>(undefined);
  const sleep = () => {
    window.clearTimeout(timer.current);
    setIsAwake(false);
  };
  const wake = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(sleep, STAYS);
    setIsAwake(true);
  };
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );
  return { isAwake, wake, sleep };
}

interface BarProps {
  readonly bar: Ref<HTMLSpanElement>;
  readonly time: number;
  readonly duration: number;
  readonly onSeek: (seconds: number) => void;
}

/** Which part of the bar is before the pointer. */
const partAt = ({ clientX, currentTarget }: PointerEvent<HTMLSpanElement>): number => {
  const { left, width } = currentTarget.getBoundingClientRect();
  return Math.min(1, Math.max(0, (clientX - left) / width));
};

/** How far it is, with what is loaded, and the time at the pointer. */
function Bar({ bar, time, duration, onSeek }: BarProps) {
  const [pointed, setPointed] = useState<number>();
  return (
    <span
      ref={bar}
      role="slider"
      tabIndex={0}
      aria-label="Position"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={`${sayTime(time)} of ${sayTime(duration)}`}
      className="group/bar relative mx-1.5 flex h-full min-w-8 flex-1 cursor-pointer touch-none items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onPointerDown={(event) => {
        if (event.button === 0) {
          event.currentTarget.setPointerCapture(event.pointerId);
          onSeek(partAt(event) * duration);
        }
      }}
      onPointerMove={(event) => {
        setPointed(partAt(event));
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          onSeek(partAt(event) * duration);
        }
      }}
      onPointerLeave={() => {
        setPointed(undefined);
      }}
    >
      <span className="relative block h-1 w-full overflow-hidden rounded-full bg-foreground/15">
        <span className="absolute inset-0 origin-left scale-x-(--loaded,0) bg-foreground/20" />
        <span className="absolute inset-0 origin-left scale-x-(--played,0) bg-primary" />
      </span>
      <span className="pointer-events-none absolute inset-x-0 translate-x-[calc(var(--played,0)*100%)]">
        <span className="absolute top-1/2 left-0 size-2.5 -translate-1/2 rounded-full bg-foreground transition-[scale] group-hover/bar:scale-125 motion-reduce:transition-none pointer-coarse:size-3.5" />
      </span>
      {pointed !== undefined && duration > 0 && (
        <span
          aria-hidden
          className="glass-popup pointer-events-none absolute bottom-full mb-1 -translate-x-1/2 rounded-md px-1.5 py-0.5 text-2xs tabular-nums"
          style={{ left: `${pointed * 100}%` }}
        >
          {sayTime(pointed * duration)}
        </span>
      )}
    </span>
  );
}

const ControlButton = ({
  label,
  keys,
  onPress,
  className,
  children,
  isPressed,
}: {
  readonly label: string;
  readonly keys?: string;
  readonly onPress: () => void;
  readonly className?: string;
  readonly isPressed?: boolean;
  readonly children: ReactNode;
}) => (
  <Button
    size="icon-xs"
    variant="ghost-muted"
    aria-label={label}
    aria-pressed={isPressed}
    title={keys === undefined ? label : `${label} (${keys})`}
    className={cn("text-foreground/85", isPressed === true && "bg-accent text-foreground", className)}
    onClick={onPress}
  >
    {children}
  </Button>
);

/**
 * Plays a video with controls in the look of Loft, as small as what it is in, or as large as the screen. It may stand in a
 * line of a text, so nothing in it is a block to HTML.
 */
export function VideoPlayer({
  src,
  name,
  isSeen = true,
  isLarge = false,
  className,
  download,
  onOpen,
  onError,
  ref,
}: VideoPlayerProps) {
  const frame = useRef<HTMLSpanElement>(null);
  const { video, bar, state, on } = useVideo();
  const { isFull, toggleFull } = useFullscreen(frame, video);
  const { isAwake, wake, sleep } = useAwake();
  const [open, setOpen] = useState<"speed" | "more">();
  const { isPlaying, time, duration, speed, isLooping, volume, hasSound } = state;
  /** Large, they have a place of their own below it. */
  const isBelow = isLarge && !isFull;
  const isShown = isBelow || !isPlaying || isAwake || open !== undefined;
  const canFloat = document.pictureInPictureEnabled;

  useImperativeHandle(ref, () => ({ toggle: () => (video.current === null ? undefined : toggle(video.current)) }), [
    video,
  ]);
  const stop = useEffectEvent(() => {
    video.current?.pause();
  });
  useEffect(() => {
    if (!isSeen) {
      stop();
    }
  }, [isSeen]);

  const press = on(toggle);
  const loop = on((element) => {
    element.loop = !element.loop;
    element.dispatchEvent(new Event("loopchange"));
  });
  const onKeyDown = (event: KeyboardEvent) => {
    // A button is pressed by it, and so is what a menu has.
    const isOfButton = event.key === " " && event.target instanceof HTMLButtonElement;
    if (
      video.current !== null &&
      !isOfButton &&
      open === undefined &&
      pressKey(video.current, event.nativeEvent, toggleFull)
    ) {
      event.preventDefault();
      wake();
    }
  };
  /** In fullscreen nothing beside the player is seen. */
  const container = isFull ? frame : undefined;
  const opening = (menu: "speed" | "more") => ({
    open: open === menu,
    onOpenChange: (isOpen: boolean) => {
      setOpen(isOpen ? menu : undefined);
    },
  });

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys of all that is in it
    <span
      ref={frame}
      role="group"
      aria-label={name}
      tabIndex={-1}
      data-full={isFull || undefined}
      className={cn(
        "@container/player relative isolate block overflow-hidden outline-none",
        isLarge ? "flex size-full flex-col" : "bg-black",
        className,
        isFull && "size-full bg-black",
        isFull && !isShown && "cursor-none",
      )}
      onKeyDown={onKeyDown}
      onPointerMove={({ pointerType }) => {
        if (pointerType === "mouse") {
          wake();
        }
      }}
      onPointerLeave={({ pointerType }) => {
        if (pointerType === "mouse") {
          sleep();
        }
      }}
    >
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- a file has none of its own */}
      <video
        ref={video}
        aria-label={name}
        src={src}
        playsInline
        preload="metadata"
        className={cn("size-full object-contain", isBelow && "h-auto min-h-0 flex-1")}
        onError={onError}
        onClick={(event) => {
          frame.current?.focus({ preventScroll: true });
          const isTouch =
            event.nativeEvent instanceof globalThis.PointerEvent && event.nativeEvent.pointerType === "touch";
          // The first touch only brings the controls back.
          if (isTouch && !isShown) {
            wake();
          } else {
            press();
            wake();
          }
        }}
        onDoubleClick={toggleFull}
      />
      <span
        {...{ [CONTROLS]: "" }}
        className={cn(
          "glass-popup mx-auto flex h-8 max-w-3xl items-center gap-1.5 rounded-lg px-1.5 text-xs shadow-sm transition-opacity duration-200 has-focus-visible:opacity-100 motion-reduce:transition-none pointer-coarse:h-11 pointer-coarse:gap-2.5 pointer-coarse:px-2.5",
          isBelow ? "my-2 w-[calc(100%---spacing(4))] shrink-0" : "absolute inset-x-2 bottom-2",
          (isLarge || isFull) && "h-10 gap-2 px-2",
          isFull && "bottom-[calc(--spacing(4)+var(--safe-bottom,0px))]",
          !isShown && "pointer-events-none opacity-0 has-focus-visible:pointer-events-auto",
        )}
      >
        <ControlButton label={isPlaying ? "Pause" : "Play"} keys="Space" onPress={press}>
          {isPlaying ? <PauseIcon className="fill-current" /> : <PlayIcon className="fill-current" />}
        </ControlButton>
        <span className="shrink-0 tabular-nums">
          {sayTime(time)}
          <span className="text-muted-foreground @max-[24rem]/player:hidden"> / {sayTime(duration)}</span>
        </span>
        <Bar
          bar={bar}
          time={time}
          duration={duration}
          onSeek={(seconds) => {
            on((element) => {
              goTo(element, seconds);
            })();
          }}
        />
        {hasSound && (
          <span className="group/volume flex items-center">
            <ControlButton
              label={volume === 0 ? "Unmute" : "Mute"}
              keys="M"
              onPress={on((element) => {
                element.muted = !element.muted;
              })}
            >
              {volume === 0 ? <VolumeXIcon /> : <Volume2Icon />}
            </ControlButton>
            <input
              type="range"
              aria-label="Volume"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              className="h-1 w-14 cursor-pointer accent-primary @max-[30rem]/player:hidden pointer-coarse:hidden"
              onKeyDown={(event) => {
                // These are its own, and would go through the video or the pictures.
                if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") {
                  event.stopPropagation();
                }
              }}
              onChange={({ target }) => {
                on((element) => {
                  setVolume(element, target.valueAsNumber);
                })();
              }}
            />
          </span>
        )}
        <Menu {...opening("speed")}>
          <MenuTrigger
            render={
              <Button
                size="xs"
                variant="ghost-muted"
                aria-label={`Speed: ${speed}×`}
                title="Speed"
                className="px-1 text-foreground/85 tabular-nums @max-[16rem]/player:hidden"
              />
            }
          >
            {speed}×
          </MenuTrigger>
          <MenuPopup side="top" align="center" container={container} className="min-w-24">
            <MenuRadioGroup
              value={speed}
              onValueChange={(next: number) => {
                on((element) => {
                  element.playbackRate = next;
                })();
              }}
            >
              {SPEEDS.map((one) => (
                <MenuRadioItem key={one} value={one} closeOnClick>
                  {one}×
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
        <ControlButton
          label="Loop"
          keys="L"
          isPressed={isLooping}
          className="@max-[24rem]/player:hidden"
          onPress={loop}
        >
          <RepeatIcon />
        </ControlButton>
        <Menu {...opening("more")}>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="More for this video"
                title="More"
                className="text-foreground/85"
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup side="top" align="end" container={container}>
            <MenuItem closeOnClick={false} onClick={on((element) => stepFrame(element, -1))}>
              Previous frame <MenuShortcut>,</MenuShortcut>
            </MenuItem>
            <MenuItem closeOnClick={false} onClick={on((element) => stepFrame(element, 1))}>
              Next frame <MenuShortcut>.</MenuShortcut>
            </MenuItem>
            <MenuSeparator />
            <MenuCheckboxItem checked={isLooping} onCheckedChange={loop}>
              Loop
            </MenuCheckboxItem>
            {canFloat && (
              <MenuItem onClick={on((element) => void element.requestPictureInPicture().catch(() => undefined))}>
                Picture in picture
              </MenuItem>
            )}
            {download !== undefined && <MenuItem onClick={download}>Download</MenuItem>}
          </MenuPopup>
        </Menu>
        {onOpen !== undefined && !isFull && (
          <ControlButton label="Open large" onPress={onOpen}>
            <Maximize2Icon />
          </ControlButton>
        )}
        <ControlButton
          label={isFull ? "Leave fullscreen" : "Fullscreen"}
          keys="F"
          // Large, it is there again.
          className={cn(onOpen !== undefined && "@max-[24rem]/player:hidden")}
          onPress={toggleFull}
        >
          {isFull ? <MinimizeIcon /> : <MaximizeIcon />}
        </ControlButton>
      </span>
    </span>
  );
}
