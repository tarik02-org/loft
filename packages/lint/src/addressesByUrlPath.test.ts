import { addressesByUrlPath } from "./addressesByUrlPath.ts";
import { holds } from "./testing/holds.ts";

const FILE = "plugins/github/src/server/pictures.ts";

holds("addresses-by-url-path", addressesByUrlPath, {
  taken: [
    [FILE, "const page = UrlPath.make`https://example.com/tides/${name}?at=${place}`;"],
    [FILE, "http.get(UrlPath.make`${UrlPath.raw(base)}/tides/${name}`);"],
    // The beginning of an address, and one that is whole by now.
    [FILE, "http.get(`${base}/tides`);"],
    [FILE, "HttpClientRequest.get(`${base}/rest/api${path}`);"],
    [FILE, "const home = `https://${host}:${port}/tides`;"],
    // A file, an ID, and words.
    [FILE, "const file = `${folder}/${name}`;"],
    [FILE, "const id = `/toolCalls/${index}/arguments`;"],
    [FILE, "const words = `Is it ${name}? Then height=${height}`;"],
    [FILE, "const sheet = new URL(`../src/${file}`, import.meta.url);"],
    ["plugins/github/src/server/pictures.test.ts", "http.get(`https://example.com/tides/${name}`);"],
  ],
  refused: [
    [FILE, "const page = `https://example.com/tides/${name}`;"],
    [FILE, "const page = `${home}/tides?at=${place}`;"],
    [FILE, "const more = `&row=${row}`;"],
    [FILE, "http.get(`${base}/tides/${name}`);"],
    [FILE, "HttpClientRequest.del(`/tides/${name}/heights`);"],
    [FILE, "HttpClientRequest.make(method)(`${base}/tides/${name}`);"],
    [FILE, "const answer = fetch(`/tides/${name}`);"],
    [FILE, "const address = new URL(`${base}/tides/${name}`);"],
    [FILE, "const address = URL.parse(`/tides/${name}`, base);"],
    [FILE, "Socket.makeWebSocket(`${base}/tides/${name}`);"],
  ],
});
