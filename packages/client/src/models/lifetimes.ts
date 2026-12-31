const HOUR = 60;

/** For how long the provider keeps a conversation: `5 min`, `1 hour`. */
export const lifetimeInWords = (minutes: number): string => {
  const hours = minutes / HOUR;
  return Number.isInteger(hours) ? `${hours} ${hours === 1 ? "hour" : "hours"}` : `${minutes} min`;
};
