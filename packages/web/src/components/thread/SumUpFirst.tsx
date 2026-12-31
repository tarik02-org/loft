import { shortTokens } from "@loft/domain/usageWords";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { LayersIcon, Minimize2Icon } from "lucide-react";

interface SumUpFirstProps {
  /** How many tokens the conversation takes. */
  readonly size: number;
  readonly isOn: boolean;
  readonly onChange: (isOn: boolean) => void;
}

/** What becomes of a long conversation that its provider has forgotten, before the message is sent. */
export function SumUpFirst({ size, isOn, onChange }: SumUpFirstProps) {
  const tokens = shortTokens(size);
  const words = isOn ? `Compact ${tokens}` : `Keep ${tokens}`;
  return (
    <ComposerControl
      size="xs"
      aria-label={words}
      title={
        isOn ? `Compacts ${tokens} tokens before sending the message` : `The agent reads all ${tokens} tokens again`
      }
      onClick={() => {
        onChange(!isOn);
      }}
    >
      {isOn ? <Minimize2Icon /> : <LayersIcon />}
      <span data-yields="">{words}</span>
    </ComposerControl>
  );
}
