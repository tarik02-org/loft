import { Volume2Icon, VolumeXIcon } from "lucide-react";

import { ControlButton } from "#/media/ControlButton.tsx";

interface VideoVolumeProps {
  /** 0 where it is muted. */
  readonly volume: number;
  readonly onMute: () => void;
  readonly onChange: (volume: number) => void;
}

/** How loud it is. Where there is little room, it is only on or off. */
export const VideoVolume = ({ volume, onMute, onChange }: VideoVolumeProps) => (
  <span className="group/volume flex items-center">
    <ControlButton label={volume === 0 ? "Unmute" : "Mute"} keys="M" onPress={onMute}>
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
        onChange(target.valueAsNumber);
      }}
    />
  </span>
);
