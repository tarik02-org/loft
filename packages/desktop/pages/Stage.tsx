import { LoftMark } from "@loft/ui/LoftMark";
import type { ReactNode } from "react";

interface StageProps {
  readonly title: string;
  readonly children: ReactNode;
}

export function Stage({ title, children }: StageProps) {
  return (
    <main className="mx-auto flex min-h-svh max-w-[480px] flex-col justify-center px-6 pt-14 pb-10">
      <div aria-hidden className="loft-drag-bar fixed inset-x-0 top-0 h-9" />
      <div className="loft-stage-enter grid grid-cols-1 gap-6">
        <header className="grid gap-5">
          <div className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <span className="grid size-7 place-items-center rounded-[18%] bg-primary text-primary-foreground">
              <LoftMark className="h-1/2" />
            </span>
            Loft
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
        </header>
        {children}
      </div>
    </main>
  );
}
