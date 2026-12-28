import { expect, test } from "bun:test";

process.env["VITE_DEMO"] = "true";
const { supabase } = await import("@/integrations/supabase/client");
const { fetchTimetable, withLeave, withSlots, withSubstitutions } = await import("./timetable");

const data = {
  teachers: [],
  slots: [
    { id: "1", teacher_id: "a", day: "Monday", period: "P1", class_name: "6A", subject: "Art" },
  ],
  leaves: [],
  substitutions: [
    { id: "2", day: "Monday", period: "P1", absent_teacher_id: "b", sub_teacher_id: "a" },
    { id: "3", day: "Tuesday", period: "P1", absent_teacher_id: "b", sub_teacher_id: "a" },
  ],
};

test("loads every slot of a school with more than 1,000 of them", async () => {
  const before = (await fetchTimetable()).slots.length;
  const extra = Array.from({ length: 2000 }, (_, i) => ({
    teacher_id: `t${i}`,
    day: "Monday",
    period: "P1",
  }));
  await supabase.from("schedule_slots").insert(extra);
  const { slots } = await fetchTimetable();
  expect(slots.length).toBe(before + 2000);
  expect(new Set(slots.map((s) => s.id)).size).toBe(slots.length);
});

test("marking leave drops that teacher's covers on that day only, and can be undone", () => {
  const away = withLeave(data, { teacherId: "a", day: "Monday", onLeave: true });
  expect(away.leaves.length).toBe(1);
  expect(away.substitutions.map((s) => s.id)).toEqual(["3"]);
  expect(withLeave(away, { teacherId: "a", day: "Monday", onLeave: false }).leaves).toEqual([]);
});

test("substitute changes replace or remove the matching period only", () => {
  const log = {
    day: "Monday",
    period: "P1",
    absent_teacher_name: "",
    sub_teacher_name: "",
    class_name: "",
    subject: "",
    action: "assigned" as const,
  };
  const change = { day: "Monday", period: "P1", absentId: "b", log };
  const replaced = withSubstitutions(data, [{ ...change, subId: "c" }]).substitutions;
  expect(replaced.map((s) => s.sub_teacher_id)).toEqual(["a", "c"]);
  const removed = withSubstitutions(data, [{ ...change, subId: null }]).substitutions;
  expect(removed.map((s) => s.id)).toEqual(["3"]);
});

test("slot changes update existing periods and add missing ones", () => {
  const { slots } = withSlots(data, "a", [
    { day: "Monday", period: "P1", class_name: "7B", subject: "Art" },
    { day: "Monday", period: "P2", class_name: "8A", subject: "Art" },
  ]);
  expect(slots.map((s) => [s.period, s.class_name])).toEqual([
    ["P1", "7B"],
    ["P2", "8A"],
  ]);
});
