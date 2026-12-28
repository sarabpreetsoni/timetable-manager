import { expect, test } from "bun:test";

import { createDemoClient } from "./demo-client";

type Rows = { data: Record<string, unknown>[] };

test("demo timetable never puts one class in two places at once", async () => {
  const { data } = (await createDemoClient().from("schedule_slots").select()) as Rows;
  const taken = data
    .filter((s) => s["class_name"])
    .map((s) => `${s["day"]}|${s["period"]}|${s["class_name"]}`);
  expect(new Set(taken).size).toBe(taken.length);
});

test("upsert replaces the row with the same key instead of adding another", async () => {
  const db = createDemoClient();
  const row = { day: "Monday", period: "P1", absent_teacher_id: "a" };
  const options = { onConflict: "day,period,absent_teacher_id" };
  await db.from("substitutions").upsert({ ...row, sub_teacher_id: "b" }, options);
  await db.from("substitutions").upsert({ ...row, sub_teacher_id: "c" }, options);
  const { data } = (await db.from("substitutions").select()) as Rows;
  expect(data.map((s) => s["sub_teacher_id"])).toEqual(["c"]);
});

test("deleting a teacher removes their timetable and nobody else's", async () => {
  const db = createDemoClient();
  const { data: teachers } = (await db.from("teachers").select()) as Rows;
  await db.from("teachers").delete().eq("id", teachers[0]?.["id"]);
  const { data: left } = (await db.from("teachers").select()) as Rows;
  const { data: slots } = (await db.from("schedule_slots").select()) as Rows;
  expect(left.length).toBe(teachers.length - 1);
  expect(slots.length).toBe(left.length * 48);
  expect(slots.some((s) => s["teacher_id"] === teachers[0]?.["id"])).toBe(false);
});
