import { expect, mock, test } from "bun:test";

mock.module("@/integrations/supabase/client", () => ({ supabase: {} }));
const { parseTeacherSheet, sameTeacherName } = await import("./teacher-excel");

const header = [
  "Day",
  ...["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"].flatMap((p) => [
    `${p} Class`,
    `${p} Subject`,
  ]),
];

test("reads the teacher name and separate class / subject columns", () => {
  const rows = [["Teacher", "Mr X"], [], header, ["monday", "7A", "Math", "8B", "", "", "Art"]];
  const { teacherName, drafts } = parseTeacherSheet(rows, "Science");
  expect(teacherName).toBe("Mr X");
  expect(drafts).toHaveLength(8);
  expect(drafts[0]).toEqual({ day: "Monday", period: "P1", class_name: "7A", subject: "Math" });
  // blank subject falls back to the teacher's default subject
  expect(drafts[1]).toEqual({ day: "Monday", period: "P2", class_name: "8B", subject: "Science" });
  // blank class is a free period, even if a subject was typed
  expect(drafts[2]).toEqual({ day: "Monday", period: "P3", class_name: "", subject: "" });
});

test("accepts short day names, flexible header spacing, and skips blank rows", () => {
  const loose = header.map((h) => h.toUpperCase().replace(" ", "  "));
  const { teacherName, drafts } = parseTeacherSheet([loose, ["Tue", "9C"], [], ["Sat"]], "");
  expect(teacherName).toBe("");
  expect(drafts.map((d) => d.day)).toEqual([
    ...Array(8).fill("Tuesday"),
    ...Array(8).fill("Saturday"),
  ]);
});

test("rejects bad layouts with a clear message", () => {
  expect(() => parseTeacherSheet([["Name", "P1"]], "")).toThrow(/Day/);
  expect(() => parseTeacherSheet([["Day", "P1 Class", "P1 Subject"]], "")).toThrow(/P2 Class/);
  expect(() => parseTeacherSheet([header, ["Funday"]], "")).toThrow(/not a day/);
  expect(() => parseTeacherSheet([header, ["Mon"], ["Monday"]], "")).toThrow(/more than once/);
  expect(() => parseTeacherSheet([header], "")).toThrow(/no day rows/);
});

test("teacher name check ignores case and extra spaces", () => {
  expect(sameTeacherName("  Asha   Example ", "asha example")).toBe(true);
  expect(sameTeacherName("teacher a", "Teacher B")).toBe(false);
});
