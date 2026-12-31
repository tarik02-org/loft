interface Drawing {
  readonly path: string;
  /** Its own color, which has to be seen on light and on dark; without one it is that of the text. */
  readonly color?: string;
  /** The square that it is drawn in; one of 24 without it. */
  readonly viewBox?: string;
}

/** The mark of a service, drawn in one color, for wherever an icon goes. What it stands for is said beside it. */
export const makeMark = ({ path, color = "currentColor", viewBox = "0 0 24 24" }: Drawing) =>
  function Mark({ className }: { readonly className?: string }) {
    return (
      <svg aria-hidden viewBox={viewBox} fill={color} fillRule="evenodd" className={className}>
        <path d={path} />
      </svg>
    );
  };
