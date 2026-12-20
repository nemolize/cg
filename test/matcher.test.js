import { expect, test } from "vitest";

import { buildMatcher } from "../src/matcher.js";

function opts(over) {
  return {
    pattern: "",
    regex: false,
    fixed: false,
    ignoreCase: false,
    root: "/tmp",
    role: "any",
    includeMeta: false,
    context: 2,
    resume: false,
    printResume: false,
    json: false,
    color: "never",
    ...over,
  };
}

test("substring match by default", () => {
  const m = buildMatcher(opts({ pattern: "cat" }));
  expect(m.test("concatenate")).toBe(true);
  expect(m.test("dog")).toBe(false);
});

test("regex-special chars are literal by default", () => {
  const m = buildMatcher(opts({ pattern: "a.b" }));
  expect(m.test("a.b")).toBe(true);
  expect(m.test("axb")).toBe(false);
});

test("--regex enables regex semantics", () => {
  const m = buildMatcher(opts({ pattern: "a.b", regex: true }));
  expect(m.test("axb")).toBe(true);
});

test("--fixed overrides --regex", () => {
  const m = buildMatcher(opts({ pattern: "a.b", regex: true, fixed: true }));
  expect(m.test("axb")).toBe(false);
  expect(m.test("a.b")).toBe(true);
});

test("--ignore-case", () => {
  const m = buildMatcher(opts({ pattern: "Hello", ignoreCase: true }));
  expect(m.test("say hello there")).toBe(true);
});

test("ranges returns match spans for highlighting", () => {
  const m = buildMatcher(opts({ pattern: "ab" }));
  expect(m.ranges("ab_ab")).toEqual([
    [0, 2],
    [3, 5],
  ]);
});

test("invalid regex throws a clear error", () => {
  expect(() => buildMatcher(opts({ pattern: "(", regex: true }))).toThrow(
    /invalid regular expression/,
  );
});

test("test() is stateless across calls (global flag lastIndex reset)", () => {
  const m = buildMatcher(opts({ pattern: "x", regex: true }));
  expect(m.test("x")).toBe(true);
  expect(m.test("x")).toBe(true);
  expect(m.test("x")).toBe(true);
});

test("zero-width regex matches highlight nothing, a real match still does", () => {
  const m = buildMatcher(opts({ pattern: "a*", regex: true }));
  expect(m.ranges("bab")).toEqual([[1, 2]]);
  for (const pattern of ["^", "$", "\\b", "(?=a)"]) {
    expect(
      buildMatcher(opts({ pattern, regex: true })).ranges("ab ab"),
    ).toEqual([]);
  }
});

test("lines above the size cap are skipped, not evaluated (ReDoS guard)", () => {
  // Pattern that catastrophically backtracks against a long "aaaa...!" input.
  const m = buildMatcher(opts({ pattern: "(a+)+$", regex: true }));
  const huge = "a".repeat(1_000_001) + "!";
  const start = Date.now();
  expect(m.test(huge)).toBe(false);
  expect(m.ranges(huge)).toEqual([]);
  expect(Date.now() - start).toBeLessThan(1000);
});

test("no pattern matches every line and highlights none", () => {
  const m = buildMatcher(opts({ pattern: undefined }));
  expect(m.test("anything")).toBe(true);
  expect(m.test("")).toBe(true);
  expect(m.ranges("anything")).toEqual([]);
});

test("no pattern stays match-everything under --regex", () => {
  const m = buildMatcher(opts({ pattern: undefined, regex: true }));
  expect(m.test("anything")).toBe(true);
  expect(m.ranges("anything")).toEqual([]);
});

test("an empty pattern is still a real pattern, not the no-pattern case", () => {
  const m = buildMatcher(opts({ pattern: "" }));
  expect(m.test("anything")).toBe(true);
  expect(m.ranges("ab")).toEqual([]);
});

const REGEX_LINE_LIMIT = 1_000_000;

function lineOfLength(length, needle) {
  return "x".repeat(length - needle.length) + needle;
}

test.each([
  ["default", {}],
  ["--fixed", { fixed: true }],
  ["--fixed overriding --regex", { fixed: true, regex: true }],
  ["--ignore-case", { ignoreCase: true }],
])(
  "literal search (%s) matches on both sides of the regex limit",
  (_, over) => {
    const m = buildMatcher(opts({ pattern: "needle", ...over }));
    for (const length of [REGEX_LINE_LIMIT, REGEX_LINE_LIMIT + 1]) {
      const line = lineOfLength(length, "needle");
      expect(m.test(line)).toBe(true);
      expect(m.ranges(line)).toEqual([[length - 6, length]]);
    }
  },
);

test("--ignore-case literal search past the limit ignores case", () => {
  const m = buildMatcher(opts({ pattern: "needle", ignoreCase: true }));
  const line = lineOfLength(REGEX_LINE_LIMIT + 1, "NEEDLE");
  expect(m.test(line)).toBe(true);
  expect(m.ranges(line)).toEqual([
    [REGEX_LINE_LIMIT - 5, REGEX_LINE_LIMIT + 1],
  ]);
});

test("--regex matches at the limit but skips one unit past it", () => {
  const m = buildMatcher(opts({ pattern: "needle", regex: true }));
  const atLimit = lineOfLength(REGEX_LINE_LIMIT, "needle");
  expect(m.test(atLimit)).toBe(true);
  expect(m.ranges(atLimit)).toEqual([[REGEX_LINE_LIMIT - 6, REGEX_LINE_LIMIT]]);
  const past = lineOfLength(REGEX_LINE_LIMIT + 1, "needle");
  expect(m.test(past)).toBe(false);
  expect(m.ranges(past)).toEqual([]);
});
