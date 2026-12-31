import { Button } from "@loft/ui/button";
import { Note } from "@loft/ui/notes";
import { LaptopIcon, ServerIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface ChoiceProps {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly says: string;
  readonly children: ReactNode;
}

const Choice = ({ icon: Icon, title, says, children }: ChoiceProps) => (
  <section className="grid gap-3 rounded-xl border bg-card p-4">
    <div className="flex gap-3">
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
      <div className="grid gap-1">
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="text-sm text-muted-foreground">{says}</p>
      </div>
    </div>
    {children}
  </section>
);

interface WherePageProps {
  readonly trouble: string | undefined;
  readonly onHere: () => void;
  readonly onThere: () => void;
}

/** Asks where Loft is to run. What it means to have agents on one's own computer is said before that is chosen. */
export function WherePage({ trouble, onHere, onThere }: WherePageProps) {
  return (
    <main className="relative mx-auto grid min-h-svh w-full max-w-md content-center gap-4 p-6 pt-12">
      <div aria-hidden className="loft-drag-bar fixed inset-x-0 top-0 h-9" />
      <div className="loft-stage-enter grid gap-4">
        <h1 className="text-xl font-semibold tracking-tight">Where should Loft run?</h1>
        <Choice
          icon={LaptopIcon}
          title="On this computer"
          says="Loft starts when you sign in to this computer, and agents continue while this app is closed."
        >
          <Note tone="warning">
            On macOS and Linux, Loft limits what agent commands can change to project folders and temporary files. On
            Windows or without a working sandbox, normal commands run as you. File tools can still reach your other
            files, including SSH keys. Your permission level decides when agents ask first.
          </Note>
          <Button onClick={onHere}>Use this computer</Button>
        </Choice>
        <Choice
          icon={ServerIcon}
          title="On a server"
          says="You already have Loft running somewhere, and know its address."
        >
          <Button variant="outline" onClick={onThere}>
            Connect to a server
          </Button>
        </Choice>
        {trouble !== undefined && (
          <Note tone="bad" role="alert">
            {trouble}
          </Note>
        )}
      </div>
    </main>
  );
}
