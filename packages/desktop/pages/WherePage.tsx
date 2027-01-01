import { Button } from "@loft/ui/button";
import { Note } from "@loft/ui/notes";
import { ArrowRightIcon, LaptopIcon, ServerIcon, ShieldAlertIcon } from "lucide-react";

import { Stage } from "./Stage.tsx";

interface WherePageProps {
  readonly trouble: string | undefined;
  readonly onHere: () => void;
  readonly onThere: () => void;
}

export function WherePage({ trouble, onHere, onThere }: WherePageProps) {
  return (
    <Stage title="Where should Loft run?">
      <section className="grid gap-3">
        <div className="flex items-center gap-2.5 font-medium">
          <LaptopIcon aria-hidden className="size-5 text-primary" />
          <h2>On this computer</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Loft starts when you sign in to this computer. Agents keep working when you close the app.
        </p>
        <div className="flex items-start gap-2.5 rounded-lg bg-warning/8 p-3 text-xs leading-relaxed">
          <ShieldAlertIcon aria-hidden className="mt-0.5 size-4.5 shrink-0 text-warning-foreground" />
          <p>
            On macOS and Linux, Loft limits what agent commands can change to project folders and temporary files. On
            Windows or without a working sandbox, normal commands run as you. File tools can still reach your other
            files, including SSH keys. Your permission level decides when agents ask first.
          </p>
        </div>
        <Button className="mt-1 justify-self-start" onClick={onHere}>
          Use this computer <ArrowRightIcon />
        </Button>
      </section>

      <section className="grid gap-3 border-t border-border/60 pt-6">
        <div className="flex items-center gap-2.5 font-medium">
          <ServerIcon aria-hidden className="size-5 text-primary" />
          <h2>On a server</h2>
        </div>
        <p className="text-sm text-muted-foreground">Connect to an existing Loft server using its address.</p>
        <Button className="mt-1 justify-self-start" variant="outline" onClick={onThere}>
          Connect to a server <ArrowRightIcon />
        </Button>
      </section>

      {trouble !== undefined && (
        <Note tone="bad" role="alert">
          {trouble}
        </Note>
      )}
    </Stage>
  );
}
