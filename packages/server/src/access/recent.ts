/** Process-local hints only: a miss asks again, as after a restart. */
export const makeRecent = () => {
  const keys = new Set<string>();
  const add = (key: string) => {
    keys.delete(key);
    keys.add(key);
    if (keys.size > 1024) {
      const oldest = keys.values().next();
      if (!oldest.done) {
        keys.delete(oldest.value);
      }
    }
  };

  return {
    add,
    has: (key: string) => {
      if (!keys.has(key)) {
        return false;
      }
      add(key);
      return true;
    },
  };
};
