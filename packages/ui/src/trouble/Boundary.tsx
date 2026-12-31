import { Component } from "react";
import type { ReactNode } from "react";

import { isMissingPart, whyMissing } from "#/trouble/missingPart.ts";
import { Trouble } from "#/trouble/Trouble.tsx";
import type { TroubleAction } from "#/trouble/Trouble.tsx";
import { detailsOf } from "#/trouble/troubleDetails.ts";

export interface Broken {
  readonly error: unknown;
  /** Draws again what broke. */
  readonly retry: () => void;
}

interface BoundaryProps {
  /** The plugin whose part it is, for the log. */
  readonly plugin?: string | undefined;
  /** What stands in the place of what broke. */
  readonly instead: (broken: Broken) => ReactNode;
  readonly children: ReactNode;
}

/** Keeps what breaks in one part of the page from breaking the rest. All boundaries of the app are this one. */
export class Boundary extends Component<BoundaryProps, { readonly thrown: { readonly error: unknown } | undefined }> {
  override state: { readonly thrown: { readonly error: unknown } | undefined } = { thrown: undefined };
  static getDerivedStateFromError(error: unknown) {
    return { thrown: { error } };
  }
  readonly retry = () => {
    this.setState({ thrown: undefined });
  };
  override render() {
    const { thrown } = this.state;
    return thrown === undefined ? this.props.children : this.props.instead({ error: thrown.error, retry: this.retry });
  }
}

interface PartProps {
  /** What is said when it breaks, such as "This tab broke". */
  readonly says: string;
  /** What else can be done than to try again. */
  readonly actions?: ReadonlyArray<TroubleAction> | undefined;
}

const RELOAD: TroubleAction = {
  name: "Reload",
  onAct: () => {
    window.location.reload();
  },
};

/** What stands in the place of a part that has room for it. */
export const BrokenPart = ({ error, retry, says, actions = NONE }: Broken & PartProps) =>
  isMissingPart(error) ? (
    <Trouble {...whyMissing()} actions={[RELOAD, ...actions]} details={detailsOf(error)} />
  ) : (
    <Trouble
      kind="broken"
      says={says}
      actions={[{ name: "Try again", onAct: retry }, ...actions]}
      details={detailsOf(error)}
    />
  );

const NONE: ReadonlyArray<TroubleAction> = [];

interface PartBoundaryProps extends PartProps {
  readonly plugin?: string | undefined;
  readonly children: ReactNode;
}

/** For a part with room of its own, as a tab or a dialog: says there that it broke. */
export const PartBoundary = ({ plugin, says, actions, children }: PartBoundaryProps) => (
  <Boundary plugin={plugin} instead={(broken) => <BrokenPart says={says} actions={actions} {...broken} />}>
    {children}
  </Boundary>
);
