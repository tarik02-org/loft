import { Maximize2Icon, MaximizeIcon, MinimizeIcon, PauseIcon, PlayIcon, RepeatIcon } from "lucide-react";
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import type { KeyboardEvent, Ref } from "react";

import { cn } from "#/base/utils.ts";
import { ControlButton } from "#/media/ControlButton.tsx";
import { MoreMenu } from "#/media/MoreMenu.tsx";
import { SpeedMenu } from "#/media/SpeedMenu.tsx";
import { useVideo } from "#/media/useVideo.ts";
import { VideoBar } from "#/media/VideoBar.tsx";
import { goTo, pressKey, sayTime, setVolume, stepFrame, toggle } from "#/media/videoState.ts";
import { VideoVolume } from "#/media/VideoVolume.tsx";
import { useFullscreen } from "#/page/useFullscreen.ts";
import { useWhileTouched } from "#/page/useWhileTouched.ts";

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
  const { isTouched, touch, byMouse } = useWhileTouched();
  const [open, setOpen] = useState<"speed" | "more">();
  const { isPlaying, time, duration, speed, isLooping, volume, hasSound } = state;
  /** Large, they have a place of their own below it. */
  const isBelow = isLarge && !isFull;
  const isShown = isBelow || !isPlaying || isTouched || open !== undefined;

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
      touch();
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
      {...byMouse}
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
            touch();
          } else {
            press();
            touch();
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
        <VideoBar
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
          <VideoVolume
            volume={volume}
            onMute={on((element) => {
              element.muted = !element.muted;
            })}
            onChange={(next) => {
              on((element) => {
                setVolume(element, next);
              })();
            }}
          />
        )}
        <SpeedMenu
          {...opening("speed")}
          container={container}
          speed={speed}
          onChange={(next) => {
            on((element) => {
              element.playbackRate = next;
            })();
          }}
        />
        <ControlButton
          label="Loop"
          keys="L"
          isPressed={isLooping}
          className="@max-[24rem]/player:hidden"
          onPress={loop}
        >
          <RepeatIcon />
        </ControlButton>
        <MoreMenu
          {...opening("more")}
          container={container}
          isLooping={isLooping}
          onLoop={loop}
          onStep={(by) => {
            on((element) => {
              stepFrame(element, by);
            })();
          }}
          onFloat={
            document.pictureInPictureEnabled
              ? on((element) => void element.requestPictureInPicture().catch(() => undefined))
              : undefined
          }
          download={download}
        />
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
