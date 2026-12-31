/** A value, or that there is one. How long it is, is not said. */
export const ValueText = ({ value }: { readonly value: string | undefined }) =>
  value === undefined ? (
    <span role="img" aria-label="Hidden" className="font-mono text-sm leading-6 text-muted-foreground select-none">
      ••••••••••••
    </span>
  ) : (
    <code className="block max-h-36 overflow-y-auto font-mono text-sm leading-6 break-all whitespace-pre-wrap select-all">
      {value}
    </code>
  );
