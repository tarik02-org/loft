import { Outline } from "#/motion/Outline.tsx";

/** About what will be there, as nobody knows yet how high it gets. */
export const DiagramOutline = () => (
  <Outline className="relative flex h-40 flex-col items-center justify-center gap-8">
    <span aria-hidden className="outline-bar h-8 w-28" />
    <span aria-hidden className="flex gap-12">
      <span className="outline-bar h-8 w-24" />
      <span className="outline-bar h-8 w-24" />
    </span>
  </Outline>
);
