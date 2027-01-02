interface SaidProps {
  /** Each with its name. Those that nothing was said of are left out. */
  readonly parts: ReadonlyArray<readonly [name: string, text: string | null]>;
}

/** What an agent said of a problem, as plain text. */
export const Said = ({ parts }: SaidProps) => (
  <dl className="grid min-w-0 gap-1.5">
    {parts.map(
      ([name, text]) =>
        text !== null && (
          <div key={name} className="grid gap-x-3 sm:grid-cols-[4.5rem_1fr]">
            <dt className="text-xs leading-5 text-muted-foreground">{name}</dt>
            <dd data-find="" className="min-w-0 wrap-anywhere whitespace-pre-wrap">
              {text}
            </dd>
          </div>
        ),
    )}
  </dl>
);
