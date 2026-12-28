import { supabase } from "@/integrations/supabase/client";

export const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const PERIODS = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"] as const;

export type Teacher = {
  id: string;
  name: string;
  default_subject: string;
};

export type Slot = {
  id: string;
  teacher_id: string;
  day: string;
  period: string;
  class_name: string;
  subject: string;
};

export type Leave = { id: string; teacher_id: string; day: string };

export type Substitution = {
  id: string;
  day: string;
  period: string;
  absent_teacher_id: string;
  sub_teacher_id: string;
};

export type TimetableData = {
  teachers: Teacher[];
  slots: Slot[];
  leaves: Leave[];
  substitutions: Substitution[];
};

// Supabase returns at most 1,000 rows per request, and each teacher has 48 slots.
const PAGE_SIZE = 1000;

async function fetchAllSlots(): Promise<Slot[]> {
  const slots: Slot[] = [];
  for (;;) {
    const { data, error } = await supabase
      .from("schedule_slots")
      .select("id,teacher_id,day,period,class_name,subject")
      .order("id")
      .range(slots.length, slots.length + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    slots.push(...data);
    if (data.length < PAGE_SIZE) return slots;
  }
}

export async function fetchTimetable(): Promise<TimetableData> {
  const [teachers, slots, leaves, substitutions] = await Promise.all([
    supabase.from("teachers").select("id,name,default_subject").order("created_at"),
    fetchAllSlots(),
    supabase.from("leaves").select("id,teacher_id,day"),
    supabase
      .from("substitutions")
      .select("id,day,period,absent_teacher_id,sub_teacher_id"),
  ]);

  const err = teachers.error || leaves.error || substitutions.error;
  if (err) throw new Error(err.message);

  return {
    teachers: teachers.data ?? [],
    slots,
    leaves: leaves.data ?? [],
    substitutions: substitutions.data ?? [],
  };
}

export function slotKey(teacherId: string, day: string, period: string) {
  return `${teacherId}|${day}|${period}`;
}

export function indexSlots(slots: Slot[]) {
  const map = new Map<string, Slot>();
  for (const s of slots) map.set(slotKey(s.teacher_id, s.day, s.period), s);
  return map;
}

/** Teachers who are free (and not overloaded) for a given day + period. */
export function getFreeTeachers(
  data: TimetableData,
  day: string,
  period: string,
): Teacher[] {
  const slotMap = indexSlots(data.slots);
  const onLeave = new Set(
    data.leaves.filter((l) => l.day === day).map((l) => l.teacher_id),
  );
  const daySubs = data.substitutions.filter((s) => s.day === day);

  return data.teachers.filter((teacher) => {
    if (onLeave.has(teacher.id)) return false;

    const slot = slotMap.get(slotKey(teacher.id, day, period));
    if (slot && slot.class_name !== "") return false;

    const alreadySubbingNow = daySubs.some(
      (s) => s.period === period && s.sub_teacher_id === teacher.id,
    );
    if (alreadySubbingNow) return false;

    const activeToday = PERIODS.filter((p) => {
      const s = slotMap.get(slotKey(teacher.id, day, p));
      return s && s.class_name !== "";
    }).length;
    const subsToday = daySubs.filter((s) => s.sub_teacher_id === teacher.id).length;
    const freePeriods = PERIODS.length - activeToday;

    return freePeriods - subsToday > 0;
  });
}

export type DraftSlot = {
  day: string;
  period: string;
  class_name: string;
  subject: string;
};

export type Conflict = { kind: "class" | "substitution"; message: string };

/**
 * Detect scheduling conflicts for a teacher's pending schedule changes:
 * - another teacher already assigned to the same class/room in that day+period
 * - the teacher is already covering a substitution in that day+period
 */
export function findConflicts(
  data: TimetableData,
  teacherId: string,
  drafts: DraftSlot[],
): Conflict[] {
  const conflicts: Conflict[] = [];
  const nameOf = (id: string) =>
    data.teachers.find((t) => t.id === id)?.name ?? "Another teacher";

  for (const d of drafts) {
    const className = d.class_name.trim();
    if (!className) continue;

    for (const s of data.slots) {
      if (s.teacher_id === teacherId) continue;
      if (s.day !== d.day || s.period !== d.period) continue;
      if (s.class_name.trim().toLowerCase() !== className.toLowerCase()) continue;
      conflicts.push({
        kind: "class",
        message: `${d.day} ${d.period}: ${className} is already taken by ${nameOf(
          s.teacher_id,
        )} (${s.subject || "no subject"}).`,
      });
    }

    const sub = data.substitutions.find(
      (s) => s.day === d.day && s.period === d.period && s.sub_teacher_id === teacherId,
    );
    if (sub) {
      conflicts.push({
        kind: "substitution",
        message: `${d.day} ${d.period}: already covering a substitution for ${nameOf(
          sub.absent_teacher_id,
        )}.`,
      });
    }
  }

  return conflicts;
}

export type AdjustmentHistoryEntry = {
  id: string;
  day: string;
  period: string;
  absent_teacher_name: string;
  sub_teacher_name: string;
  class_name: string;
  subject: string;
  action: string;
  created_at: string;
};

/** Adjustment (substitution) log for the last 7 days. */
export async function fetchAdjustmentHistory(): Promise<AdjustmentHistoryEntry[]> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("adjustment_history")
    .select(
      "id,day,period,absent_teacher_name,sub_teacher_name,class_name,subject,action,created_at",
    )
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return data ?? [];
}

/**
 * Writes are restricted to signed-in staff by the database policies.
 * Fail early with a friendly message instead of a raw permission error.
 */
export async function requireSignedIn() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) {
    throw new Error("Please sign in to make changes to the timetable.");
  }
}

export type AdjustmentLog = Omit<AdjustmentHistoryEntry, "id" | "created_at" | "action"> & {
  action: "assigned" | "removed";
};

export async function logAdjustments(entries: AdjustmentLog[]) {
  if (entries.length > 0) await supabase.from("adjustment_history").insert(entries);
}

// ── Local versions of each change, so the screen can update before the database replies ──

export type LeaveChange = { teacherId: string; day: string; onLeave: boolean };

export function withLeave(data: TimetableData, change: LeaveChange): TimetableData {
  const { teacherId, day, onLeave } = change;
  const leaves = data.leaves.filter((l) => l.teacher_id !== teacherId || l.day !== day);
  if (!onLeave) return { ...data, leaves };
  return {
    ...data,
    leaves: [...leaves, { id: `new|${teacherId}|${day}`, teacher_id: teacherId, day }],
    // An absent teacher can no longer cover for others.
    substitutions: data.substitutions.filter(
      (s) => s.day !== day || s.sub_teacher_id !== teacherId,
    ),
  };
}

export type SubstitutionChange = {
  day: string;
  period: string;
  absentId: string;
  /** null removes the substitute */
  subId: string | null;
  log: AdjustmentLog;
};

export function withSubstitutions(
  data: TimetableData,
  changes: SubstitutionChange[],
): TimetableData {
  const changed = new Set(changes.map((c) => slotKey(c.absentId, c.day, c.period)));
  return {
    ...data,
    substitutions: [
      ...data.substitutions.filter(
        (s) => !changed.has(slotKey(s.absent_teacher_id, s.day, s.period)),
      ),
      ...changes.flatMap((c) =>
        c.subId
          ? [
              {
                id: `new|${slotKey(c.absentId, c.day, c.period)}`,
                day: c.day,
                period: c.period,
                absent_teacher_id: c.absentId,
                sub_teacher_id: c.subId,
              },
            ]
          : [],
      ),
    ],
  };
}

export function withSlots(
  data: TimetableData,
  teacherId: string,
  drafts: DraftSlot[],
): TimetableData {
  const slots = indexSlots(data.slots);
  for (const d of drafts) {
    const key = slotKey(teacherId, d.day, d.period);
    slots.set(key, {
      id: slots.get(key)?.id ?? `new|${key}`,
      teacher_id: teacherId,
      day: d.day,
      period: d.period,
      class_name: d.class_name,
      subject: d.subject,
    });
  }
  return { ...data, slots: [...slots.values()] };
}
