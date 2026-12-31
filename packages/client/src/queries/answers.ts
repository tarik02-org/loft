export interface Answer<Data> {
  readonly data: Data | undefined;
  readonly error: Error | null;
  readonly isFetching: boolean;
}

/** Only what is drawn of several answers: these are the same things again as long as they say the same. */
export const answersOf = <Data>(results: ReadonlyArray<Answer<Data>>): ReadonlyArray<Answer<Data>> =>
  results.map(({ data, error, isFetching }) => ({ data, error, isFetching }));
