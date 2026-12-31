import { Spinner } from "#/base/spinner.tsx";
import type { ReactNode } from "react";

interface ReadPartProps<Data> {
  readonly data: Data | undefined;
  readonly error: Error | null;
  readonly children: (data: Data) => ReactNode;
}

/** What is read of the context: itself once it is there, and until then the wait for it, or why it did not come. */
export const ReadPart = <Data,>({ data, error, children }: ReadPartProps<Data>) =>
  error !== null ? (
    <p role="alert" className="text-xs text-error-foreground">
      {error.message}
    </p>
  ) : data === undefined ? (
    <Spinner size="xs" />
  ) : (
    children(data)
  );
