import { expect, it } from "vite-plus/test";

import {
  agentName,
  answerIn,
  isSentOut,
  NOBODY,
  repliesIn,
  toAgentsIn,
  withoutAnswers,
  withoutAnswersTo,
} from "./replies.ts";
import type { Reply } from "./replies.ts";
import { ThreadId } from "./Thread.ts";

const replies = (text: string) =>
  repliesIn(text).flatMap((one): ReadonlyArray<Reply> => (one._tag === "Reply" ? [one] : []));
const said = (text: string) => replies(text).map(({ to, text: words }) => [to, words]);
const words = (text: string) => repliesIn(text).flatMap((one) => (one._tag === "Words" ? [one.text] : []));

it("tells what goes to a place from what stays in the thread", () => {
  const text =
    'I look first.\n\n<reply to="harbour">\nAt **six**.\n</reply>\n\nNow the crane. <reply to="anna">Mended.</reply>';
  expect(said(text)).toEqual([
    ["harbour", "At **six**."],
    ["anna", "Mended."],
  ]);
  expect(words(text)).toEqual(["I look first.", "Now the crane."]);
});

it("knows that silence is meant, what is for the channel, and one that names no place", () => {
  expect(said('<reply to="nobody"/>')).toEqual([[NOBODY, ""]]);
  expect(replies('<reply to="a" in="channel">x</reply>')[0]?.isInChannel).toBe(true);
  expect(said("<reply>x</reply>")).toEqual([["", "x"]]);
});

it("knows which message an answer is to, and the words of it that are to be shown", () => {
  expect(replies('<reply to="a" on="418" quote="At six?">Yes.</reply>')[0]).toMatchObject({
    on: "418",
    quote: "At six?",
  });
  expect(replies('<reply to="a" on="">Yes.</reply>')[0]).toMatchObject({ on: undefined, quote: undefined });
});

it("knows which messages are to be forwarded, and takes nothing else for one", () => {
  expect(replies('<forward on="7, 8 9" to="pier"/>')).toMatchObject([
    { to: "pier", forwards: ["7", "8", "9"], on: undefined, text: "" },
  ]);
  expect(replies('<forward to="pier"/>')[0]?.forwards).toEqual([]);
  expect(replies('<reply to="pier" on="7">Six.</reply>')[0]?.forwards).toBeUndefined();
});

it("knows what is put on a message, and what is taken back", () => {
  expect(replies('<react to="pier" on="7" with="👍"/> <react to="pier" without="👍"/>')).toMatchObject([
    { to: "pier", on: "7", reaction: { emoji: "👍", isBack: false }, forwards: undefined, text: "", isClosed: true },
    { to: "pier", on: undefined, reaction: { emoji: "👍", isBack: true } },
  ]);
  expect(replies('<react to="pier"/>')[0]?.reaction).toEqual({ emoji: "", isBack: false });
  expect(replies('<reply to="pier" with="👍">Six.</reply>')[0]?.reaction).toBeUndefined();
});

it("has no half of a tag while the agent writes it", () => {
  expect(repliesIn('Well. <reply to="ha', false)).toMatchObject([{ _tag: "Words", text: "Well." }]);
  expect(repliesIn('<reply to="harbour">At six</re', false)).toMatchObject([{ text: "At six", isClosed: false }]);
});

const pier = agentName(ThreadId.make("3f2a9c1e-0000-4000-8000-000000000001"));
const crane = agentName(ThreadId.make("7b0d4e55-0000-4000-8000-000000000002"));
const both = `The pier asked.\n\n<reply to="${pier}">At six.</reply>\n\n<reply to="${crane}">Mended.</reply> <reply to="harbour">Hello.</reply>`;

it("tells agents apart from places, and from what is for whoever reads the thread", () => {
  expect(toAgentsIn(both)).toEqual({ names: [pier, crane], isAll: false });
  expect(toAgentsIn(`<reply to="${pier}">At six.</reply>\n<reply to="nobody"/>`)).toEqual({
    names: [pier],
    isAll: true,
  });
  expect(toAgentsIn('<reply to="harbour">Hello.</reply>')).toBeUndefined();
  expect(toAgentsIn(`An agent is answered by \`<reply to="${pier}">…</reply>\`.`)).toBeUndefined();
  expect([isSentOut(both), isSentOut(`<reply to="${pier}">At six.</reply>`)]).toEqual([true, false]);
});

it("gives each agent only its own words, and the thread the rest", () => {
  expect([answerIn(both, pier), answerIn(both, crane)]).toEqual(["At six.", "Mended."]);
  expect(withoutAnswers(both)).toBe('The pier asked.\n\n\n\n <reply to="harbour">Hello.</reply>');
  expect(withoutAnswersTo(both, [pier])).not.toContain("At six.");
  expect(withoutAnswersTo(both, [pier])).toContain(`<reply to="${crane}">Mended.</reply>`);
});

it("has of an answer that was cut off only what had an end", () => {
  const text = `<reply to="${pier}">At six.</reply><reply to="${pier}">Or at`;
  expect(answerIn(text, pier, { isCutOff: true })).toBe("At six.");
  expect(answerIn(text, pier, { isWhole: false })).toBe("At six.\n\nOr at");
});
