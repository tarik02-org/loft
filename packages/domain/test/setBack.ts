import { afterAll } from "vite-plus/test";

// Several files of tests have one process, each after the other. So what one changes of its environment is set back.
const { env } = process;
const before = { ...env };
afterAll(() => {
  process.env = env;
  for (const name of Object.keys(env)) {
    if (!(name in before)) {
      Reflect.deleteProperty(env, name);
    }
  }
  Object.assign(env, before);
});
