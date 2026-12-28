import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import {
  DAYS,
  PERIODS,
  fetchAdjustmentHistory,
  fetchTimetable,
  findConflicts,
  getFreeTeachers,
  indexSlots,
  logAdjustments,
  requireSignedIn,
  slotKey,
  withLeave,
  withSlots,
  withSubstitutions,
  type Conflict,
  type DraftSlot,
  type LeaveChange,
  type SubstitutionChange,
  type TimetableData,
} from "@/lib/timetable";
import { downloadTeacherExcel, readTeacherExcel, sameTeacherName } from "@/lib/teacher-excel";
import {
  exportHistoryCsv,
  exportHistoryPdf,
  exportTimetableCsv,
  exportTimetablePdf,
} from "@/lib/export";
import { useSession } from "@/hooks/useSession";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Timetable Manager - Staff Schedules & Substitutions" },
      {
        name: "description",
        content:
          "Manage teacher timetables, mark leaves and assign substitute periods. All data is saved to the cloud and shared across devices.",
      },
      { property: "og:title", content: "Timetable Manager" },
      {
        property: "og:description",
        content:
          "Manage teacher timetables, leaves and substitutions with cloud-synced data.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const TIMETABLE_KEY = ["timetable"];
const HISTORY_KEY = ["adjustment-history"];
// Live updates keep the data fresh, so switching tabs does not need to reload it every time.
const STALE_TIME = 30_000;

/** Show a change on screen before the database confirms it. Returns a function that undoes it. */
async function showNow(
  queryClient: QueryClient,
  change: (current: TimetableData) => TimetableData,
) {
  await queryClient.cancelQueries({ queryKey: TIMETABLE_KEY });
  const before = queryClient.getQueryData<TimetableData>(TIMETABLE_KEY);
  if (before) queryClient.setQueryData(TIMETABLE_KEY, change(before));
  return () => {
    queryClient.setQueryData(TIMETABLE_KEY, before);
  };
}

function Index() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useSession();

  // Redirect to sign in page if unauthenticated
  useEffect(() => {
    if (session === null) {
      navigate({ to: "/auth" });
    }
  }, [session, navigate]);

  const { data, isLoading, error } = useQuery({
    queryKey: TIMETABLE_KEY,
    queryFn: fetchTimetable,
    staleTime: STALE_TIME,
    enabled: !!session,
  });
  const { data: history } = useQuery({
    queryKey: HISTORY_KEY,
    queryFn: fetchAdjustmentHistory,
    staleTime: STALE_TIME,
    enabled: !!session,
  });

  const [day, setDay] = useState<string>(DAYS[0]);
  const [staffOpen, setStaffOpen] = useState(false);
  const [editorTeacher, setEditorTeacher] = useState<string | null>(null);
  // An uploaded Excel timetable waiting for the user to confirm it.
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: TIMETABLE_KEY });
    queryClient.invalidateQueries({ queryKey: HISTORY_KEY });
  };

  // Live updates: one save can change dozens of rows, so wait for a quiet moment and
  // reload once instead of once per row.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reloadSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (queryClient.isMutating() > 0) reloadSoon();
        else queryClient.invalidateQueries({ queryKey: TIMETABLE_KEY });
      }, 400);
    };

    const channel = supabase.channel("timetable-changes");
    for (const table of ["teachers", "schedule_slots", "leaves", "substitutions"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, reloadSoon);
    }
    channel.subscribe();

    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [queryClient]);

  if (session === undefined || session === null) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-xs text-muted-foreground">
            {session === undefined ? "Checking authorization…" : "Redirecting to sign in…"}
          </p>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <p className="text-sm text-destructive">
          Could not load the timetable: {(error as Error).message}
        </p>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-background pb-16">
      <header className="sticky top-0 z-20 border-b border-border bg-primary px-4 py-3 text-primary-foreground">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-lg font-bold leading-tight">
              Timetable Manager
            </h1>
            <p className="text-[11px] opacity-80">
              {session.user?.email ? `Signed in as ${session.user.email}` : "Cloud-synced staff scheduling"}
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!history}
              onClick={() => exportHistoryCsv(history ?? [])}
              title="Export Day-Wise Adjustment History (CSV)"
            >
              CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!history}
              onClick={() => exportHistoryPdf(history ?? [])}
              title="Export Day-Wise Adjustment History (PDF)"
            >
              PDF
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setStaffOpen(true)}>
              Staff
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={async () => {
                await supabase.auth.signOut();
                queryClient.clear();
                toast.success("Signed out successfully");
                navigate({ to: "/auth" });
              }}
            >
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <nav className="flex gap-2 overflow-x-auto pb-1">
          {DAYS.map((d) => (
            <button
              key={d}
              onClick={() => setDay(d)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-xs font-bold transition-colors ${
                d === day
                  ? "bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground border border-border"
              }`}
            >
              {d.slice(0, 3)}
            </button>
          ))}
        </nav>

        {isLoading || !data ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            Loading timetable…
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-[20rem_1fr]">
            <StaffWorkload
              data={data}
              day={day}
              onEdit={setEditorTeacher}
              refresh={refresh}
            />
            <DayBoard data={data} day={day} refresh={refresh} />
          </div>
        )}

        <AdjustmentHistory />
      </main>

      {data && (
        <>
          <StaffDialog
            open={staffOpen}
            onOpenChange={setStaffOpen}
            data={data}
            refresh={refresh}
            onImport={(pending) => {
              setStaffOpen(false);
              setPendingImport(pending);
            }}
          />
          <ImportPreview
            pending={pendingImport}
            onClose={() => setPendingImport(null)}
            data={data}
            refresh={refresh}
          />
          <ScheduleEditor
            teacherId={editorTeacher}
            onClose={() => setEditorTeacher(null)}
            data={data}
            refresh={refresh}
          />
        </>
      )}
    </div>
  );
}

function Card({
  title,
  right,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-center justify-between border-b border-border bg-muted px-4 py-3">
        <h2 className="font-display text-sm font-bold">{title}</h2>
        {right}
      </div>
      <div className="p-3">{children}</div>
    </section>
  );
}

function StaffWorkload({
  data,
  day,
  onEdit,
  refresh,
}: {
  data: TimetableData;
  day: string;
  onEdit: (id: string) => void;
  refresh: () => void;
}) {
  const queryClient = useQueryClient();
  const slotMap = useMemo(() => indexSlots(data.slots), [data.slots]);
  const leaveFor = (id: string) =>
    data.leaves.find((l) => l.teacher_id === id && l.day === day);

  const toggleLeave = useMutation({
    // One at a time, so quick clicks reach the database in order.
    scope: { id: "leave" },
    mutationFn: async (change: LeaveChange) => {
      await requireSignedIn();
      const { teacherId, onLeave, day } = change;
      if (onLeave) {
        const { error } = await supabase
          .from("leaves")
          .insert({ teacher_id: teacherId, day });
        if (error) throw error;
        await supabase
          .from("substitutions")
          .delete()
          .eq("day", day)
          .eq("sub_teacher_id", teacherId);
      } else {
        const { error } = await supabase
          .from("leaves")
          .delete()
          .eq("teacher_id", teacherId)
          .eq("day", day);
        if (error) throw error;
      }
    },
    onMutate: (change) => showNow(queryClient, (current) => withLeave(current, change)),
    onError: (e: Error, _change, undo) => {
      undo?.();
      toast.error(e.message);
    },
    // Reload only after the last queued click, so the button never flickers back.
    onSettled: () => {
      if (queryClient.isMutating() === 1) refresh();
    },
  });

  return (
    <Card
      title="Staff Workload"
      right={
        <span className="rounded-full bg-accent px-3 py-1 text-[10px] font-bold uppercase text-accent-foreground">
          {day}
        </span>
      }
    >
      <div className="space-y-2">
        {data.teachers.map((t) => {
          const classes = PERIODS.filter(
            (p) => (slotMap.get(slotKey(t.id, day, p))?.class_name ?? "") !== "",
          ).length;
          const subs = data.substitutions.filter(
            (s) => s.day === day && s.sub_teacher_id === t.id,
          ).length;
          const onLeave = Boolean(leaveFor(t.id));

          return (
            <div
              key={t.id}
              className={`rounded-xl border p-3 ${
                onLeave ? "border-destructive/40 bg-destructive/5" : "border-border"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-display text-sm font-bold">{t.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t.default_subject || "No subject"} · {classes} classes
                    {subs > 0 ? ` · ${subs} sub` : ""}
                  </p>
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => onEdit(t.id)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant={onLeave ? "destructive" : "outline"}
                    onClick={() => toggleLeave.mutate({ teacherId: t.id, day, onLeave: !onLeave })}
                  >
                    {onLeave ? "On leave" : "Leave"}
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
        {data.teachers.length === 0 && (
          <p className="p-4 text-center text-xs text-muted-foreground">
            No staff yet — add teachers from the Staff button.
          </p>
        )}
      </div>
    </Card>
  );
}

function DayBoard({
  data,
  day,
  refresh,
}: {
  data: TimetableData;
  day: string;
  refresh: () => void;
}) {
  const queryClient = useQueryClient();
  const slotMap = useMemo(() => indexSlots(data.slots), [data.slots]);
  const onLeave = data.leaves.filter((l) => l.day === day).map((l) => l.teacher_id);
  const teacherName = (id: string) =>
    data.teachers.find((t) => t.id === id)?.name ?? "Unknown";

  // Staged drafts: key = "day|period|absentId", value = selected subId (or null = remove)
  const [drafts, setDrafts] = useState<Record<string, string | null>>({});
  const hasDrafts = Object.keys(drafts).length > 0;

  const pendingChanges = (): SubstitutionChange[] =>
    Object.entries(drafts).map(([key, subId]) => {
      const [day, period, absentId] = key.split("|") as [string, string, string];
      const slot = slotMap.get(slotKey(absentId, day, period));
      const previous = data.substitutions.find(
        (s) => s.day === day && s.period === period && s.absent_teacher_id === absentId,
      );
      const shownSub = subId ?? previous?.sub_teacher_id;
      return {
        day,
        period,
        absentId,
        subId,
        log: {
          day,
          period,
          absent_teacher_name: teacherName(absentId),
          sub_teacher_name: shownSub ? teacherName(shownSub) : "",
          class_name: slot?.class_name ?? "",
          subject: slot?.subject ?? "",
          action: subId ? "assigned" : "removed",
        },
      };
    });

  const saveAll = useMutation({
    mutationFn: async (changes: SubstitutionChange[]) => {
      await requireSignedIn();
      const assigned = changes.flatMap((c) =>
        c.subId
          ? [
              {
                day: c.day,
                period: c.period,
                absent_teacher_id: c.absentId,
                sub_teacher_id: c.subId,
              },
            ]
          : [],
      );
      // Remove first: a teacher freed here may be assigned to another class below.
      const removed = await Promise.all(
        changes
          .filter((c) => !c.subId)
          .map((c) =>
            supabase
              .from("substitutions")
              .delete()
              .eq("day", c.day)
              .eq("period", c.period)
              .eq("absent_teacher_id", c.absentId),
          ),
      );
      const failed = removed.find((r) => r.error);
      if (failed?.error) throw failed.error;
      if (assigned.length > 0) {
        const { error } = await supabase
          .from("substitutions")
          .upsert(assigned, { onConflict: "day,period,absent_teacher_id" });
        if (error?.message.includes("substitutions_one_cover_per_period")) {
          throw new Error("One of these teachers is already covering another class in that period.");
        }
        if (error) throw error;
      }
      await logAdjustments(changes.map((c) => c.log));
    },
    onMutate: (changes) =>
      showNow(queryClient, (current) => withSubstitutions(current, changes)),
    onSuccess: () => {
      setDrafts({});
      toast.success("All substitutions saved");
    },
    // Drafts are kept on failure, so nothing has to be chosen again.
    onError: (e: Error, _changes, undo) => {
      undo?.();
      toast.error(e.message);
    },
    onSettled: refresh,
  });

  return (
    <Card title={`${day} periods`}>
      <div className="space-y-3">
        {PERIODS.map((period) => {
          const gaps = onLeave
            .map((id) => ({ id, slot: slotMap.get(slotKey(id, day, period)) }))
            .filter((g) => (g.slot?.class_name ?? "") !== "");
          const free = getFreeTeachers(data, day, period);
          // Teachers picked for another class in this period, but not saved yet.
          const pickedFor = new Map(
            Object.entries(drafts)
              .filter(([key, subId]) => subId && key.startsWith(`${day}|${period}|`))
              .map(([key, subId]) => [subId, key]),
          );
          const teaching = data.teachers.filter(
            (t) =>
              !onLeave.includes(t.id) &&
              (slotMap.get(slotKey(t.id, day, period))?.class_name ?? "") !== "",
          );

          return (
            <div key={period} className="rounded-xl border border-border p-3">
              <div className="mb-2 flex items-center gap-2">
                <span className="rounded-md bg-primary px-2 py-1 text-[10px] font-bold text-primary-foreground">
                  {period}
                </span>
                <span className="text-xs text-muted-foreground">
                  {teaching.length} teaching · {free.length} free
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {teaching.map((t) => {
                  const slot = slotMap.get(slotKey(t.id, day, period))!;
                  return (
                    <span
                      key={t.id}
                      className="rounded-lg bg-muted px-2 py-1 text-[11px]"
                    >
                      {t.name.split(" ").slice(-1)} · {slot.class_name} (
                      {slot.subject || "—"})
                    </span>
                  );
                })}
                {teaching.length === 0 && gaps.length === 0 && (
                  <span className="text-[11px] text-muted-foreground">
                    No classes scheduled.
                  </span>
                )}
              </div>

              {gaps.map((gap) => {
                const current = data.substitutions.find(
                  (s) =>
                    s.day === day &&
                    s.period === period &&
                    s.absent_teacher_id === gap.id,
                );
                const key = `${day}|${period}|${gap.id}`;
                const isPending = key in drafts;
                const value = isPending
                  ? (drafts[key] ?? "")
                  : (current?.sub_teacher_id ?? "");

                return (
                  <div
                    key={gap.id}
                    className={`mt-2 rounded-lg border p-2 transition-colors ${
                      isPending
                        ? "border-amber-400/60 bg-amber-50/50 dark:bg-amber-900/10"
                        : "border-accent/60 bg-accent/15"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-bold text-accent-foreground">
                        {teacherName(gap.id)} absent · {gap.slot!.class_name}{" "}
                        {gap.slot!.subject && `(${gap.slot!.subject})`}
                      </p>
                      {isPending && (
                        <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[9px] font-bold uppercase text-amber-600">
                          unsaved
                        </span>
                      )}
                    </div>
                    <select
                      value={value}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [key]: e.target.value || null,
                        }))
                      }
                      className="mt-1 w-full rounded-md border border-border bg-card px-2 py-1.5 text-xs"
                    >
                      <option value="">Assign substitute…</option>
                      {current && (
                        <option value={current.sub_teacher_id}>
                          {teacherName(current.sub_teacher_id)} (assigned)
                        </option>
                      )}
                      {free
                        .filter(
                          (t) =>
                            t.id !== current?.sub_teacher_id &&
                            (pickedFor.get(t.id) ?? key) === key,
                        )
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  </div>
                );
              })}
            </div>
          );
        })}

        {/* ── Single Save All bar at the bottom ── */}
        {hasDrafts && (
          <div className="sticky bottom-2 flex items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 shadow-md">
            <div className="flex-1">
              <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                {Object.keys(drafts).length} unsaved change{Object.keys(drafts).length > 1 ? "s" : ""}
              </p>
              <p className="text-[10px] text-emerald-600/70">
                Review your selections above, then save.
              </p>
            </div>
            <button
              type="button"
              className="text-xs text-muted-foreground underline"
              onClick={() => setDrafts({})}
            >
              Discard
            </button>
            <Button
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={saveAll.isPending}
              onClick={() => saveAll.mutate(pendingChanges())}
            >
              {saveAll.isPending ? "Saving…" : "Save All Changes"}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}


function StaffDialog({
  open,
  onOpenChange,
  data,
  refresh,
  onImport,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  data: TimetableData;
  refresh: () => void;
  onImport: (pending: PendingImport) => void;
}) {
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");

  // id of the teacher currently being edited (null = none)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editSubject, setEditSubject] = useState("");

  const startEdit = (t: TimetableData["teachers"][number]) => {
    setEditingId(t.id);
    setEditName(t.name);
    setEditSubject(t.default_subject ?? "");
  };
  const cancelEdit = () => setEditingId(null);

  // ── Add teacher ────────────────────────────────────────────────────────
  const addTeacher = useMutation({
    mutationFn: async () => {
      await requireSignedIn();
      if (!name.trim()) throw new Error("Please enter a teacher name.");
      const { data: created, error } = await supabase
        .from("teachers")
        .insert({ name: name.trim(), default_subject: subject.trim() })
        .select("id")
        .single();
      if (error) throw error;

      const rows = DAYS.flatMap((d) =>
        PERIODS.map((p) => ({
          teacher_id: created.id,
          day: d,
          period: p,
          class_name: "",
          subject: "",
        })),
      );
      const { error: slotError } = await supabase.from("schedule_slots").insert(rows);
      if (slotError) throw slotError;
    },
    onSuccess: () => {
      setName("");
      setSubject("");
      toast.success("Teacher added");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ── Edit teacher name / subject ────────────────────────────────────────
  const editTeacher = useMutation({
    mutationFn: async () => {
      await requireSignedIn();
      if (!editName.trim()) throw new Error("Name cannot be empty.");
      const { error } = await supabase
        .from("teachers")
        .update({ name: editName.trim(), default_subject: editSubject.trim() })
        .eq("id", editingId!);
      if (error) throw error;
    },
    onSuccess: () => {
      setEditingId(null);
      toast.success("Teacher updated");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ── Excel timetable per teacher ────────────────────────────────────────
  const uploadExcel = useMutation({
    mutationFn: async ({ teacher, file }: { teacher: TimetableData["teachers"][number]; file: File }) => {
      await requireSignedIn();
      const parsed = await readTeacherExcel(file, teacher);
      return { teacherId: teacher.id, fileName: file.name, ...parsed };
    },
    onSuccess: (pending) => onImport(pending),
    onError: (e: Error) => toast.error(e.message),
  });

  // ── Remove teacher ─────────────────────────────────────────────────────
  const removeTeacher = useMutation({
    mutationFn: async (id: string) => {
      await requireSignedIn();
      const { error } = await supabase.from("teachers").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Teacher removed");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">Staff Directory</DialogTitle>
        </DialogHeader>

        {/* ── Add new teacher ── */}
        <div className="space-y-2 rounded-xl border border-border p-3">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide">Add new teacher</p>
          <Input
            placeholder="Teacher name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            placeholder="Default subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          <Button
            className="w-full"
            onClick={() => addTeacher.mutate()}
            disabled={addTeacher.isPending}
          >
            {addTeacher.isPending ? "Adding…" : "Add teacher"}
          </Button>
        </div>

        {/* ── Teacher list ── */}
        <div className="space-y-2">
          {data.teachers.map((t) => (
            <div
              key={t.id}
              className="rounded-xl border border-border overflow-hidden"
            >
              {editingId === t.id ? (
                /* ── Inline edit mode ── */
                <div className="space-y-2 p-3 bg-muted/40">
                  <p className="text-[10px] font-bold uppercase text-muted-foreground tracking-wide">
                    Editing — {t.name}
                  </p>
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Teacher name"
                  />
                  <Input
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                    placeholder="Default subject"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                      onClick={() => editTeacher.mutate()}
                      disabled={editTeacher.isPending}
                    >
                      {editTeacher.isPending ? "Saving…" : "✓ Save changes"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={cancelEdit}
                      disabled={editTeacher.isPending}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                /* ── Normal row ── */
                <div className="flex items-center justify-between p-3">
                  <div>
                    <p className="text-sm font-bold">{t.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {t.default_subject || "No subject set"}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => startEdit(t)}
                    >
                      ✏️ Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => removeTeacher.mutate(t.id)}
                      disabled={removeTeacher.isPending}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              )}
              {editingId !== t.id && (
                <div className="flex gap-2 border-t border-border bg-muted/30 px-3 py-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() =>
                      downloadTeacherExcel(data, t).catch((e: Error) => toast.error(e.message))
                    }
                  >
                    ⬇ Download Excel
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    disabled={uploadExcel.isPending}
                    asChild
                  >
                    <label className="cursor-pointer">
                      {uploadExcel.isPending && uploadExcel.variables?.teacher.id === t.id
                        ? "Reading…"
                        : "⬆ Upload Excel"}
                      <input
                        type="file"
                        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        className="sr-only"
                        aria-label={`Upload timetable for ${t.name}`}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = ""; // allow choosing the same file again
                          if (file) uploadExcel.mutate({ teacher: t, file });
                        }}
                      />
                    </label>
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}


type PendingImport = {
  teacherId: string;
  fileName: string;
  teacherName: string;
  drafts: DraftSlot[];
};

/** Full-week preview of an uploaded Excel timetable; nothing is saved until Confirm. */
function ImportPreview({
  pending,
  onClose,
  data,
  refresh,
}: {
  pending: PendingImport | null;
  onClose: () => void;
  data: TimetableData;
  refresh: () => void;
}) {
  const queryClient = useQueryClient();
  const teacher = data.teachers.find((t) => t.id === pending?.teacherId) ?? null;
  const slotMap = useMemo(() => indexSlots(data.slots), [data.slots]);
  const byKey = useMemo(
    () => new Map((pending?.drafts ?? []).map((d) => [`${d.day}|${d.period}`, d])),
    [pending],
  );
  const changes = useMemo(() => {
    if (!teacher) return [];
    return (pending?.drafts ?? []).filter((d) => {
      const s = slotMap.get(slotKey(teacher.id, d.day, d.period));
      // Trim: older entries have stray spaces that the Excel round-trip drops.
      return (s?.class_name ?? "").trim() !== d.class_name || (s?.subject ?? "").trim() !== d.subject;
    });
  }, [pending, teacher, slotMap]);
  const changed = new Set(changes.map((d) => `${d.day}|${d.period}`));
  const conflicts = useMemo(
    () => (teacher ? findConflicts(data, teacher.id, changes) : []),
    [data, teacher, changes],
  );
  const nameMismatch = Boolean(
    teacher && (!pending?.teacherName || !sameTeacherName(pending.teacherName, teacher.name)),
  );
  const warn = conflicts.length > 0 || nameMismatch;

  const confirm = useMutation({
    mutationFn: async () => {
      await requireSignedIn();
      if (!teacher || changes.length === 0) return;
      const rows = changes.map((d) => ({ teacher_id: teacher.id, ...d }));
      const { error } = await supabase
        .from("schedule_slots")
        .upsert(rows, { onConflict: "teacher_id,day,period" });
      if (error) throw error;
    },
    onSuccess: async () => {
      if (teacher) await showNow(queryClient, (d) => withSlots(d, teacher.id, changes));
      toast.success(`Saved ${changes.length} period${changes.length === 1 ? "" : "s"}`);
      refresh();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const label = (c?: string, s?: string) => (c ? (s ? `${c} · ${s}` : c) : "—");

  return (
    <Dialog open={Boolean(pending)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">Preview: {teacher?.name ?? "Timetable"}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          From <span className="font-bold">{pending?.fileName}</span>. Nothing is saved until you
          press Confirm. Highlighted periods will change.
        </p>

        {nameMismatch && (
          <div className="rounded-xl border border-amber-500 bg-amber-50 p-3 text-xs text-amber-900">
            {pending?.teacherName
              ? `This file is for "${pending.teacherName}", not "${teacher?.name}". Check you picked the right file.`
              : `This file has no teacher name. Check it really is ${teacher?.name}'s timetable.`}
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-muted/60">
                <th className="p-2 text-left">Day</th>
                {PERIODS.map((p) => (
                  <th key={p} className="p-2 text-left">
                    {p}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {DAYS.map((d) => (
                <tr key={d} className="border-t border-border">
                  <td className="p-2 font-bold">{d.slice(0, 3)}</td>
                  {PERIODS.map((p) => {
                    const key = `${d}|${p}`;
                    const old = teacher ? slotMap.get(slotKey(teacher.id, d, p)) : undefined;
                    const next = byKey.get(key);
                    const isChanged = changed.has(key);
                    return (
                      <td
                        key={p}
                        className={`min-w-20 p-2 align-top ${isChanged ? "bg-amber-100 text-amber-950" : ""}`}
                      >
                        {isChanged && (
                          <div className="text-muted-foreground line-through">
                            {label(old?.class_name, old?.subject)}
                          </div>
                        )}
                        <div className={isChanged ? "font-bold" : ""}>
                          {next
                            ? label(next.class_name, next.subject)
                            : label(old?.class_name, old?.subject)}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {conflicts.length > 0 && (
          <div className="rounded-xl border border-destructive bg-destructive/10 p-3">
            <p className="text-xs font-bold text-destructive">
              {conflicts.length} conflict{conflicts.length > 1 ? "s" : ""} detected
            </p>
            <ul className="mt-1 space-y-1">
              {conflicts.map((c, i) => (
                <li key={i} className="text-[11px] text-destructive">
                  • {c.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {changes.length === 0
              ? "Nothing to change: the file matches the current timetable."
              : `${changes.length} period${changes.length === 1 ? "" : "s"} will change`}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={confirm.isPending}>
              Cancel
            </Button>
            <Button
              onClick={() => confirm.mutate()}
              disabled={confirm.isPending || changes.length === 0}
              variant={warn ? "destructive" : "default"}
            >
              {confirm.isPending ? "Saving…" : warn ? "Confirm anyway" : "Confirm"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ScheduleEditor({
  teacherId,
  onClose,
  data,
  refresh,
}: {
  teacherId: string | null;
  onClose: () => void;
  data: TimetableData;
  refresh: () => void;
}) {
  const queryClient = useQueryClient();
  const [editDay, setEditDay] = useState<string>(DAYS[0]);
  const [draft, setDraft] = useState<Record<string, { class_name: string; subject: string }>>(
    {},
  );

  const teacher = data.teachers.find((t) => t.id === teacherId) ?? null;
  const slotMap = useMemo(() => indexSlots(data.slots), [data.slots]);

  const valueFor = (period: string) => {
    const key = `${editDay}|${period}`;
    if (draft[key]) return draft[key];
    const slot = teacher ? slotMap.get(slotKey(teacher.id, editDay, period)) : undefined;
    return { class_name: slot?.class_name ?? "", subject: slot?.subject ?? "" };
  };

  const setValue = (period: string, patch: Partial<{ class_name: string; subject: string }>) => {
    const key = `${editDay}|${period}`;
    setDraft((prev) => ({ ...prev, [key]: { ...valueFor(period), ...patch } }));
  };

  const draftRows = useMemo(
    () =>
      Object.entries(draft).map(([key, value]) => {
        const [d, p] = key.split("|");
        return {
          day: d!,
          period: p!,
          class_name: value.class_name,
          subject: value.subject,
        };
      }),
    [draft],
  );

  const conflicts: Conflict[] = useMemo(
    () => (teacher ? findConflicts(data, teacher.id, draftRows) : []),
    [data, teacher, draftRows],
  );

  const [confirmConflicts, setConfirmConflicts] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      await requireSignedIn();
      if (!teacher) return;
      const rows = draftRows.map((r) => ({ teacher_id: teacher.id, ...r }));
      if (rows.length === 0) return;
      const { error } = await supabase
        .from("schedule_slots")
        .upsert(rows, { onConflict: "teacher_id,day,period" });
      if (error) throw error;
    },
    onSuccess: async () => {
      if (teacher) await showNow(queryClient, (d) => withSlots(d, teacher.id, draftRows));
      toast.success("Schedule saved");
      setDraft({});
      setConfirmConflicts(false);
      refresh();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const attemptSave = () => {
    if (conflicts.length > 0 && !confirmConflicts) {
      setConfirmConflicts(true);
      toast.warning(
        `${conflicts.length} scheduling conflict${conflicts.length > 1 ? "s" : ""} found`,
      );
      return;
    }
    save.mutate();
  };

  return (
    <Dialog
      open={Boolean(teacherId)}
      onOpenChange={(v) => {
        if (!v) {
          setDraft({});
          setConfirmConflicts(false);
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">
            {teacher?.name ?? "Schedule"}
          </DialogTitle>
        </DialogHeader>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {DAYS.map((d) => (
            <button
              key={d}
              onClick={() => setEditDay(d)}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[11px] font-bold ${
                d === editDay
                  ? "bg-primary text-primary-foreground"
                  : "border border-border bg-card text-muted-foreground"
              }`}
            >
              {d.slice(0, 3)}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          {PERIODS.map((p) => {
            const v = valueFor(p);
            const hasConflict = conflicts.some((c) =>
              c.message.startsWith(`${editDay} ${p}:`),
            );
            return (
              <div
                key={p}
                className={`rounded-xl border p-2 ${
                  hasConflict ? "border-destructive bg-destructive/5" : "border-border"
                }`}
              >
                <p className="mb-1 text-[10px] font-bold uppercase text-muted-foreground">
                  {p}
                </p>
                <div className="flex gap-2">
                  <Input
                    placeholder="Class (blank = free)"
                    value={v.class_name}
                    onChange={(e) => setValue(p, { class_name: e.target.value })}
                  />
                  <Input
                    placeholder="Subject"
                    value={v.subject}
                    onChange={(e) => setValue(p, { subject: e.target.value })}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {conflicts.length > 0 && (
          <div className="rounded-xl border border-destructive bg-destructive/10 p-3">
            <p className="text-xs font-bold text-destructive">
              {conflicts.length} conflict{conflicts.length > 1 ? "s" : ""} detected
            </p>
            <ul className="mt-1 space-y-1">
              {conflicts.map((c, i) => (
                <li key={i} className="text-[11px] text-destructive">
                  • {c.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        <Button
          onClick={attemptSave}
          disabled={save.isPending}
          variant={conflicts.length > 0 && confirmConflicts ? "destructive" : "default"}
        >
          {conflicts.length > 0
            ? confirmConflicts
              ? "Save anyway"
              : "Check & save schedule"
            : "Save schedule"}
        </Button>

      </DialogContent>
    </Dialog>
  );
}

function AdjustmentHistory() {
  const { data: history } = useQuery({
    queryKey: HISTORY_KEY,
    queryFn: fetchAdjustmentHistory,
    staleTime: STALE_TIME,
  });

  // Group entries by their timetable day (e.g. "Monday", "Tuesday"…)
  type HistoryRow = NonNullable<typeof history>[number];
  const grouped = useMemo(() => {
    const map = new Map<string, HistoryRow[]>();
    for (const h of history ?? []) {
      if (!map.has(h.day)) map.set(h.day, []);
      map.get(h.day)!.push(h);
    }
    // Sort days by most recent entry within each group
    return Array.from(map.entries()).sort(([, aEntries], [, bEntries]) => {
      const aLatest = new Date(aEntries[0]?.created_at ?? 0).getTime();
      const bLatest = new Date(bEntries[0]?.created_at ?? 0).getTime();
      return bLatest - aLatest;
    });
  }, [history]);

  // Track which day clusters are expanded (all open by default)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (day: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(day) ? next.delete(day) : next.add(day);
      return next;
    });

  return (
    <Card
      title="Adjustment History"
      right={
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[10px] font-semibold"
            disabled={!history || history.length === 0}
            onClick={() => history && exportHistoryCsv(history)}
          >
            CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[10px] font-semibold"
            disabled={!history || history.length === 0}
            onClick={() => history && exportHistoryPdf(history)}
          >
            PDF
          </Button>
          <span className="rounded-full bg-muted px-3 py-1 text-[10px] font-bold uppercase text-muted-foreground">
            Last 7 days
          </span>
        </div>
      }
    >
      {grouped.length === 0 ? (
        <p className="p-4 text-center text-xs text-muted-foreground">
          No adjustments recorded in the last 7 days.
        </p>
      ) : (
        <div className="space-y-3">
          {grouped.map(([day, entries]) => {
            const isCollapsed = collapsed.has(day);
            const assignedCount = (entries ?? []).filter((e) => e.action === "assigned").length;
            const removedCount = (entries ?? []).filter((e) => e.action === "removed").length;

            return (
              <div key={day} className="overflow-hidden rounded-xl border border-border">
                {/* Day cluster header */}
                <button
                  type="button"
                  onClick={() => toggle(day)}
                  className="flex w-full items-center justify-between gap-2 bg-muted px-4 py-2.5 text-left transition-colors hover:bg-muted/80"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-bold">{day}</span>
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                      {(entries ?? []).length} change{(entries ?? []).length !== 1 ? "s" : ""}
                    </span>
                    {assignedCount > 0 && (
                      <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/30 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                        {assignedCount} assigned
                      </span>
                    )}
                    {removedCount > 0 && (
                      <span className="rounded-full bg-rose-100 dark:bg-rose-900/30 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-400">
                        {removedCount} removed
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {isCollapsed ? "▶ Show" : "▼ Hide"}
                  </span>
                </button>

                {/* Entries */}
                {!isCollapsed && (
                  <div className="divide-y divide-border">
                    {(entries ?? []).map((h) => (
                      <div
                        key={h.id}
                        className="flex items-start justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            {/* Action pill */}
                            <span
                              className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase ${
                                h.action === "assigned"
                                  ? "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400"
                                  : "bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-400"
                              }`}
                            >
                              {h.action}
                            </span>
                            <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                              {h.period}
                            </span>
                            <span className="text-xs font-bold truncate">
                              {h.class_name || "—"}
                              {h.subject ? ` (${h.subject})` : ""}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {h.action === "removed"
                              ? `Cover removed for ${h.absent_teacher_name}${
                                  h.sub_teacher_name ? ` · was ${h.sub_teacher_name}` : ""
                                }`
                              : `${h.sub_teacher_name} covering ${h.absent_teacher_name}`}
                          </p>
                        </div>
                        <span className="whitespace-nowrap text-[10px] text-muted-foreground shrink-0">
                          {new Date(h.created_at).toLocaleString(undefined, {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

