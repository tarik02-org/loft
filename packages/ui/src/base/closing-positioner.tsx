import { useState } from "react";
import type { ComponentProps } from "react";

interface HeldProps extends ComponentProps<"div"> {
  readonly isOpen: boolean;
}

/** What closes stays where it was: what it hung on may be gone or moved by then, and it would jump. */
function Held({ isOpen, style, ...props }: HeldProps) {
  const [last, setLast] = useState(style);
  if (isOpen && last !== style) {
    setLast(style);
  }
  const { position, top, right, bottom, left, transform } = last ?? {};
  return <div {...props} style={isOpen ? style : { ...style, position, top, right, bottom, left, transform }} />;
}

export const renderClosingPositioner = (props: ComponentProps<"div">, state: { readonly open: boolean }) => (
  <Held {...props} isOpen={state.open} />
);
