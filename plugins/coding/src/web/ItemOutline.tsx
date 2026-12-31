import { Outline, OutlineBar, OutlineLines } from "@loft/ui/Outline";

/**
 * The outline of a pull request or an issue: its bar, its title with what is beside it, what it says, and
 * the talk. On a phone the bar is under them.
 */
export const ItemOutline = () => (
  <Outline className="flex h-full w-full flex-col bg-background">
    <div aria-hidden className="flex h-10 shrink-0 items-center gap-4 border-b border-border/60 px-4 max-md:hidden">
      <OutlineBar letters={6} />
      <OutlineBar letters={34} />
    </div>
    <div
      aria-hidden
      className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-7 overflow-clip px-4 pt-5"
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <OutlineBar letters={56} className="h-3" />
        <OutlineLines lines={[38]} />
      </div>
      <OutlineLines lines={[92, 86, 95, 40, 0, 88, 64]} />
      {[1, 2, 3].map((n) => (
        <div key={n} className="flex gap-3">
          <span className="outline-bar size-6 shrink-0 rounded-full" />
          <OutlineLines lines={[24, 80, 52]} className="flex-1 pt-1" />
        </div>
      ))}
    </div>
    <div aria-hidden className="hidden shrink-0 gap-2 border-t border-border/60 p-2 max-md:flex">
      {[1, 2].map((n) => (
        <span key={n} className="h-11 flex-1 rounded-md bg-foreground/8" />
      ))}
      <span className="w-11" />
    </div>
  </Outline>
);
