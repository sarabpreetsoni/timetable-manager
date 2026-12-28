import { expect, test } from "bun:test";

process.env["VITE_DEMO"] = "true";
const { csvEscape } = await import("./export");

test("cells that Excel would run as formulas are exported as text", () => {
  expect(csvEscape('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
  for (const risky of ["+1", "-1", "@SUM(A1)"]) expect(csvEscape(risky)).toBe(`'${risky}`);
  expect(csvEscape("7A, 7B")).toBe('"7A, 7B"');
  expect(csvEscape("Ms. Rivera")).toBe("Ms. Rivera");
});
