import { expect, it } from "vite-plus/test";

import { isEmpty, readable, sizeIn } from "./words.ts";

const OWN = "https://forge.example/pictures/a?x=1";
const isOfHost = (address: string) => address === OWN;

it("leaves tags out of a text, but not the pictures and videos that its host has", () => {
  const image = `<img width="300" alt="The [new] map" src="https://forge.example/pictures/a?x=1" />`;
  expect(readable(`<b>Now:</b>\n${image}`, isOfHost)).toBe(
    `Now:\n${String.raw`![The \[new\] map]`}(<${OWN}#width=300>)`,
  );
  expect(readable(`Look: <video src="${OWN}" controls></video>`, isOfHost)).toBe(`Look: \n\n<${OWN}>`);
  expect(readable('<img src="https://elsewhere.example/a.png">Words', isOfHost)).toBe("Words");
  const sized = `<img height='40' width=50% src="${OWN}">`;
  expect(readable(sized, isOfHost)).toBe(`![](<${OWN}#width=50%25&height=40>)`);
  expect([isEmpty(image, isOfHost), isEmpty(image)]).toEqual([false, true]);
});

it("keeps words apart where a tag was between them, and leaves no space where there was one", () => {
  expect(readable("<b>Now</b> then")).toBe("Now then");
  expect(readable("One<br> two <img src=a.png> three")).toBe("One two three");
  expect(readable("<p> Begins\n<sub> so</sub></p> and ends")).toBe("Begins\nso and ends");
});

it("leaves blocks of code as they are written, but for those in a comment", () => {
  const diagram = '```mermaid\r\nflowchart TB\r\n  a["Ship<br/>order"] --> b\r\n```';
  expect(readable(`<b>So:</b>\r\n\r\n${diagram}\r\n\r\n<sub>Then</sub>`)).toBe(`So:\r\n\r\n${diagram}\r\n\r\nThen`);
  expect(readable(`Now\n<!--\n~~~\nls\n~~~\n-->\n> ~~~\n> <!-- a -->\n> ~~~`)).toBe(
    "Now\n\n> ~~~\n> <!-- a -->\n> ~~~",
  );
});

it("reads the size that a picture had in HTML, and nothing else for one", () => {
  expect(sizeIn(`${OWN}#width=220&height=40`)).toEqual({ width: "220", height: "40" });
  expect(sizeIn(`${OWN}#width=50%25`)).toEqual({ width: "50%" });
  expect(sizeIn(`${OWN}#width=calc(1px)&height=-4`)).toEqual({});
  expect(sizeIn(OWN)).toEqual({});
});
