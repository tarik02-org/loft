import { createContext, createElement, useContext } from "react";
import type { ComponentType, ReactNode } from "react";

import type { AboutProps } from "../kit/About.ts";
import type { EnvironmentNoticeProps } from "../kit/EnvironmentNotice.ts";
import type { LevelProps } from "../kit/Level.ts";
import type { NewEnvironmentOfProps } from "../kit/NewEnvironmentOf.ts";
import type { MayAskForProps } from "../kit/MayAskFor.ts";
import type { ModelOptionRowProps, TextOptionRowProps } from "../kit/OptionRows.ts";
import type { PathFieldProps } from "../kit/PathField.ts";
import type { PermissionsOfProps } from "../kit/PermissionsOf.ts";
import type { TerminalScreenProps } from "../kit/TerminalScreen.ts";
import type { ThreadFieldProps } from "../kit/ThreadField.ts";
import type { MessageFieldProps, ProjectFieldProps, WorkFieldsProps } from "../kit/WorkFields.ts";
import { missing } from "./missing.ts";

/** What the app draws for plugins. They import each from `kit/`, where it is described, and know nothing of this. */
export interface AppParts {
  readonly About: AboutProps;
  readonly EnvironmentNotice: EnvironmentNoticeProps;
  readonly Level: LevelProps;
  readonly LoginCommand: object;
  readonly MayAskFor: MayAskForProps;
  readonly MessageField: MessageFieldProps;
  readonly ModelOptionRow: ModelOptionRowProps;
  readonly NewEnvironmentOf: NewEnvironmentOfProps;
  readonly PathField: PathFieldProps;
  readonly PermissionsOf: PermissionsOfProps;
  readonly ProjectField: ProjectFieldProps;
  readonly TerminalScreen: TerminalScreenProps;
  readonly TextOptionRow: TextOptionRowProps;
  readonly ThreadField: ThreadFieldProps;
  readonly WorkFields: WorkFieldsProps;
}
export type DrawnByApp = { readonly [Name in keyof AppParts]: ComponentType<AppParts[Name]> };

/** Some of them where only these are drawn, as in a test. */
export const AppPartsContext = createContext<Partial<DrawnByApp>>({});

export const fromApp = <Name extends keyof AppParts>(name: Name) =>
  function FromApp(props: AppParts[Name]): ReactNode {
    // SAFETY: what stands under a name takes the props of that name, which TypeScript does not follow through a variable.
    const Part = useContext(AppPartsContext)[name] as ComponentType<AppParts[Name]> | undefined;
    return createElement(Part ?? missing(), props);
  };
