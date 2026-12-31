interface LoftMarkProps {
  readonly className?: string;
}

/** The L of Loft's icon, without its ground: `packages/web/public/icon.svg`. */
export const LoftMark = ({ className }: LoftMarkProps) => (
  <svg aria-hidden viewBox="176 128 168 256" fill="currentColor" className={className}>
    <path d="M176 128h56v200h112v56H176z" />
  </svg>
);
