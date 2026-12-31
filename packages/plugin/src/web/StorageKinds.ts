import type { CredentialRef } from "@loft/domain/Credential";
import type { Storage, StorageKindId, StorageSettings } from "@loft/domain/Storage";
import type { Reason } from "@loft/utils/Reason";
import type * as Effect from "effect/Effect";
import type { ComponentType } from "react";

import { Opening } from "../Opening.ts";
import type { Icon } from "./Tab.tsx";

export interface StorageDialogProps {
  /** None to add one. */
  readonly storage: Storage | undefined;
  /** Loft tries it before it is taken: this fails with what is wrong. */
  readonly onSave: (to: {
    readonly name: string;
    readonly settings: StorageSettings;
    readonly credential: CredentialRef | null;
  }) => Effect.Effect<unknown, Reason>;
  readonly onClose: () => void;
}

/** How a `StorageKind` of the server's half is set up. */
export interface StorageKindView {
  readonly kind: StorageKindId;
  /** One of them, as people call it: `S3 bucket`. */
  readonly title: string;
  readonly icon: Icon;
  /** What else it is found by. */
  readonly words?: string;
  /** Where one is, in a few words, such as its host. */
  readonly detail: (settings: StorageSettings) => string;
  /** The form for a new one, and for how one that is there is reached. */
  readonly Dialog: ComponentType<StorageDialogProps>;
}

/** Where people can have files and archives kept. They are on the page Storage. */
export class StorageKinds extends Opening<StorageKinds, StorageKindView>()("@loft/plugin/web/StorageKinds") {}
