import { Button } from "#/base/button.tsx";
import { XIcon } from "lucide-react";

/** On the corner of a tile, which is `relative`: takes it from the message. */
export const RemoveTile = ({ name, onRemove }: { readonly name: string; readonly onRemove: () => void }) => (
  <Button
    size="icon-tiny"
    variant="secondary"
    className="absolute end-1 top-1 rounded-full"
    aria-label={`Remove ${name}`}
    onClick={onRemove}
  >
    <XIcon />
  </Button>
);
