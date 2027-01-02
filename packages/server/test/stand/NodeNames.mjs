// Loaded into each server with `NODE_OPTIONS`: names lead where `STAND_NAMES` says, as with a DNS of its own. So the way
// between two servers on one machine goes through the stand, which can cut it.
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";

const own = new Map(Object.entries(JSON.parse(process.env.STAND_NAMES ?? "{}")));
const { lookup } = dns;

dns.lookup = (host, options, done) => {
  const address = own.get(host);
  if (address === undefined) {
    return lookup(host, options, done);
  }
  const answer = typeof options === "function" ? options : done;
  const isAll = typeof options === "object" && options.all === true;
  process.nextTick(() => (isAll ? answer(null, [{ address, family: 4 }]) : answer(null, address, 4)));
};
syncBuiltinESMExports();
