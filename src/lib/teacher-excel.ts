import {
  DAYS,
  PERIODS,
  indexSlots,
  slotKey,
  type DraftSlot,
  type Teacher,
  type TimetableData,
} from "@/lib/timetable";

// Layout (one sheet per teacher):
//   Teacher | <name>
//   Day | P1 Class | P1 Subject | P2 Class | P2 Subject | ... | P8 Subject
//   Monday | 7A | Math | ...
// A blank class means a free period. A class with a blank subject uses the teacher's default subject.

type Cell = string | number | boolean | Date | null | undefined;

export type ParsedTeacherSheet = { teacherName: string; drafts: DraftSlot[] };

const text = (c: Cell) => (c instanceof Date ? "" : String(c ?? "").trim());
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Turns sheet rows into schedule rows. Throws a readable error when the layout is wrong. */
export function parseTeacherSheet(rows: Cell[][], defaultSubject: string): ParsedTeacherSheet {
  const nameRow = rows.find((r) => /^teacher\s*:?$/i.test(text(r[0])));
  const teacherName = nameRow ? text(nameRow[1]) : "";

  const headerIndex = rows.findIndex((r) => r.some((c) => norm(text(c)) === "day"));
  if (headerIndex === -1) {
    throw new Error('Could not find the header row. It must start with a "Day" column.');
  }
  const header = rows[headerIndex]!.map((c) => norm(text(c)));
  const dayCol = header.indexOf("day");
  const cols = PERIODS.map((p) => ({
    period: p,
    classCol: header.indexOf(`${p.toLowerCase()} class`),
    subjectCol: header.indexOf(`${p.toLowerCase()} subject`),
  }));
  const missing = cols.flatMap((c) => [
    ...(c.classCol === -1 ? [`${c.period} Class`] : []),
    ...(c.subjectCol === -1 ? [`${c.period} Subject`] : []),
  ]);
  if (missing.length) throw new Error(`Missing columns: ${missing.join(", ")}.`);

  const drafts: DraftSlot[] = [];
  const seen = new Set<string>();
  rows.slice(headerIndex + 1).forEach((row, n) => {
    const rawDay = text(row[dayCol]);
    if (!rawDay && row.every((c) => !text(c))) return; // skip blank rows
    const day = DAYS.find((d) => d.slice(0, 3).toLowerCase() === rawDay.slice(0, 3).toLowerCase());
    if (!day)
      throw new Error(`Row ${headerIndex + n + 2}: "${rawDay}" is not a day (Monday to Saturday).`);
    if (seen.has(day)) throw new Error(`${day} appears more than once.`);
    seen.add(day);
    for (const { period, classCol, subjectCol } of cols) {
      const class_name = text(row[classCol]);
      const subject = class_name ? text(row[subjectCol]) || defaultSubject : "";
      drafts.push({ day, period, class_name, subject });
    }
  });
  if (!drafts.length) throw new Error("The sheet has no day rows.");
  return { teacherName, drafts };
}

export function sameTeacherName(a: string, b: string) {
  return norm(a) === norm(b);
}

export async function readTeacherExcel(file: File, teacher: Teacher): Promise<ParsedTeacherSheet> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Please choose an Excel .xlsx file.");
  if (file.size > 2 * 1024 * 1024) throw new Error("That file is too large (max 2 MB).");
  const { readSheet } = await import("read-excel-file/browser");
  const rows = (await readSheet(file)) as Cell[][];
  return parseTeacherSheet(rows, teacher.default_subject ?? "");
}

/** Downloads the teacher's current timetable in the upload format, ready to edit. */
export async function downloadTeacherExcel(data: TimetableData, teacher: Teacher) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const map = indexSlots(data.slots);
  const bold = (value: string) => ({ value, fontWeight: "bold" as const });
  const nameRow = [bold("Teacher"), teacher.name];
  const header = ["Day", ...PERIODS.flatMap((p) => [`${p} Class`, `${p} Subject`])].map(bold);
  const body = DAYS.map((day) => [
    day,
    ...PERIODS.flatMap((p) => {
      const s = map.get(slotKey(teacher.id, day, p));
      return s?.class_name ? [s.class_name, s.subject] : ["", ""];
    }),
  ]);
  const safeName = teacher.name.replace(/[^\w.-]+/g, "_");
  await writeXlsxFile([nameRow, [], header, ...body], {
    sheet: "Timetable",
    columns: [{ width: 14 }, ...PERIODS.flatMap(() => [{ width: 11 }, { width: 13 }])],
  }).toFile(`${safeName}-timetable.xlsx`);
}
