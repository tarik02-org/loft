/** The page that a message came from, as Electron and not the page tells it. */
export interface Sender {
  /** Of its contents, as `ElectronWindow` calls them. */
  readonly contents: number;
  readonly origin: string;
  readonly address: string;
  /** Whether it is the page of the window, and not one inside of it. */
  readonly isWholePage: boolean;
}

/** Whether it is a page of the app that its window was opened for, whose origin is `own`. */
export const isOf = ({ origin, isWholePage }: Sender, own: string): boolean => isWholePage && origin === own;
