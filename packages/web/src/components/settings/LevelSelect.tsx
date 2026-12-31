import { LEVELS } from "@loft/client/equipment/equipment";
import { Level } from "@loft/domain/Equipment";
import { Select } from "@loft/ui/select";
import { cn } from "@loft/ui/utils";

interface LevelSelectProps {
  readonly label: string;
  /** Whether the place that is changed says it. */
  readonly isSaid: boolean;
  readonly level: Level;
  readonly onSay: (level: Level) => void;
}

/** How usual something is, muted where that is said elsewhere. */
export const LevelSelect = ({ label, isSaid, level, onSay }: LevelSelectProps) => (
  <Select
    aria-label={label}
    className={cn("w-36", !isSaid && "text-muted-foreground")}
    options={Level.literals.map((one) => [one, LEVELS[one]] as const)}
    value={level}
    onChange={onSay}
  />
);
