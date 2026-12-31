/** Something that a person did here and that did not work. The page of the thread shows it above the message field. */
export interface Trouble {
  readonly title: string;
  readonly error: Error | null;
  readonly reset: () => void;
}
