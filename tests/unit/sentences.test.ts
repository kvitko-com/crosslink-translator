import { it, expect } from "vitest";
import { Sentences } from "../../packages/providers/sentences.ts";
import { agrees } from "../../packages/providers/enhanced.ts";

it("keeps a sermon sentence across completed items and short rhetorical pauses", () => {
  const parts = new Sentences();
  parts.add("When we open the Scriptures,", "one", 100);
  expect(parts.take(2300, 2000)).toBeUndefined();
  parts.add("we find that the Lord", "two", 2510);
  expect(parts.take(4800, 400)).toBeUndefined();
  parts.add(" is faithful.", "two", 5200);
  expect(parts.take(5400, 0)).toEqual({
    speech: "When we open the Scriptures, we find that the Lord is faithful.",
    started: 100,
  });
  expect(parts.pending).toBe(false);
});

it("keeps titles, references, decimals and quotations intact and timestamps the next sentence", () => {
  const parts = new Sentences();
  parts.add("Dr. Martin quoted John 3:16 and read 2.", "a", 10);
  expect(parts.take(100, 0)).toBeUndefined();
  parts.add("5 pages. “Why?” We will", "a", 120);
  expect(parts.take(150, 10)?.speech).toBe("Dr. Martin quoted John 3:16 and read 2.5 pages.");
  expect(parts.take(170, 0)).toEqual({ speech: "“Why?”", started: 120 });
  expect(parts.take(2500, 2200)).toBeUndefined();
  parts.add("see the reason", "b", 2600);
  expect(parts.take(4800, 2150)?.speech).toBe("We will see the reason");
});

it("prefers the last safe clause in a long run and preserves the remaining words", () => {
  const parts = new Sentences();
  parts.add("He came down to live among us, to preach the good news, and to", "a", 0);
  expect(parts.take(6100, 0)).toBeUndefined();
  expect(parts.take(6600, 0)?.speech).toEqual("He came down to live among us, to preach the good news,");
  parts.add(" heal the brokenhearted.", "a", 6750);
  expect(parts.take(7000, 0)?.speech).toBe("and to heal the brokenhearted.");
});

it("bounds unpunctuated speech without slicing a partial word or losing a tail", () => {
  const parts = new Sentences();
  const text = `${"a continuous passage with several words ".repeat(7)}here`;
  parts.add(text, "one", 0);
  const first = parts.take(0, 0);
  expect(first?.speech.length).toBeLessThanOrEqual(180);
  const second = parts.take(9500, 5000);
  expect([first?.speech, second?.speech].join(" ")).toBe(text);
  expect(parts.pending).toBe(false);
});

it("rejects narration that loses the end of a long sentence", () => {
  const text = "Господь пришёл в мир чтобы спасти всех людей от греха";
  expect(agrees({ text }, text)).toBe(true);
  expect(agrees({ text }, text.slice(0, text.lastIndexOf(" ")))).toBe(false);
});

it("keeps a spoken citation together and separates its introduction from a reading", () => {
  const parts = new Sentences();
  parts.add("Let us turn to Luke chapter nineteen,", "a", 0);
  parts.add(" verse ten", "a", 6800);
  expect(parts.take(7000, 0)).toBeUndefined();
  parts.add(" which reads: “For the Son of Man came to seek and to save the lost.”", "b", 7100);
  expect(parts.take(7400, 0)?.speech).toBe(
    "Let us turn to Luke chapter nineteen, verse ten which reads:",
  );
  expect(parts.take(7400, 0)?.speech).toBe("“For the Son of Man came to seek and to save the lost.”");
});

it("separates Mandarin sentences without whitespace and retains the closing quote", () => {
  const parts = new Sentences();
  parts.add("他说：“平安！”你好吗？欢迎。", "one", 100);
  expect(parts.take(300, 0)?.speech).toBe("他说：“平安！”");
  expect(parts.take(350, 0)?.speech).toBe("你好吗？");
  expect(parts.take(400, 0)?.speech).toBe("欢迎。");
  expect(parts.pending).toBe(false);
});
