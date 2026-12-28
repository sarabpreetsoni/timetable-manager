// In-memory stand-in for the Supabase client, used only when VITE_DEMO is "true".
// It covers just the calls this app makes. Data is fictional and resets on reload.
type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string } | null };

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const PERIODS = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"];
const CLASSES = ["6A", "6B", "7A", "7B", "8A", "8B", "9A", "9B", "10A", "10B"];
const TEACHERS = [
  ["Ms. Rivera", "Mathematics"],
  ["Mr. Okafor", "Science"],
  ["Mrs. Lindqvist", "English"],
  ["Mr. Tanaka", "History"],
  ["Ms. Moreau", "Geography"],
  ["Mr. Haddad", "Computer Science"],
  ["Ms. Novak", "Art"],
  ["Mr. Mensah", "Physical Education"],
];

// Supabase caps every response at this many rows by default.
const MAX_ROWS = 1000;

let nextId = 0;
const withDefaults = (row: Row): Row => ({
  id: `demo-${++nextId}`,
  created_at: new Date().toISOString(),
  ...row,
});

function seed(): Record<string, Row[]> {
  const teachers = TEACHERS.map(([name, default_subject]) =>
    withDefaults({ name, default_subject }),
  );
  const schedule_slots = teachers.flatMap((teacher, t) =>
    DAYS.flatMap((day, d) =>
      PERIODS.map((period, p) => {
        const free = (t * 3 + p + d * 2) % 4 === 0;
        return withDefaults({
          teacher_id: teacher["id"],
          day,
          period,
          // Offsetting by teacher keeps every class in one place at a time.
          class_name: free ? "" : CLASSES[(t + p + d) % CLASSES.length],
          subject: free ? "" : teacher["default_subject"],
        });
      }),
    ),
  );
  return {
    teachers,
    schedule_slots,
    leaves: [withDefaults({ teacher_id: teachers[1]?.["id"], day: "Monday" })],
    substitutions: [],
    adjustment_history: [],
    user_roles: [withDefaults({ user_id: "demo-user", role: "admin" })],
  };
}

export function createDemoClient() {
  const db = seed();
  const rowsOf = (table: string) => (db[table] ??= []);
  const session = { access_token: "", user: { id: "demo-user", email: "demo@example.com" } };
  let current: typeof session | null = session;
  const listeners = new Set<(event: string, next: typeof current) => void>();
  const setSession = (event: string, next: typeof current) => {
    current = next;
    listeners.forEach((listener) => listener(event, next));
  };

  function from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let run = (): Row[] => rowsOf(table).filter((row) => filters.every((f) => f(row)));
    let sort: ((a: Row, b: Row) => number) | undefined;
    let skip = 0;
    let max = MAX_ROWS;
    let single = false;

    const execute = (): Result => {
      const rows = run().map((row) => ({ ...row }));
      if (sort) rows.sort(sort);
      const limited = rows.slice(skip, skip + Math.min(max, MAX_ROWS));
      return { data: single ? (limited[0] ?? null) : limited, error: null };
    };

    const query = {
      select: () => query,
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return query;
      },
      gte(column: string, value: string) {
        filters.push((row) => String(row[column]) >= value);
        return query;
      },
      order(column: string, options?: { ascending?: boolean }) {
        const direction = options?.ascending === false ? -1 : 1;
        sort = (a, b) => direction * String(a[column]).localeCompare(String(b[column]));
        return query;
      },
      limit(count: number) {
        max = count;
        return query;
      },
      range(first: number, last: number) {
        skip = first;
        max = last - first + 1;
        return query;
      },
      single() {
        single = true;
        return query;
      },
      insert(input: Row | Row[]) {
        run = () => {
          const rows = [input].flat().map(withDefaults);
          rowsOf(table).push(...rows);
          return rows;
        };
        return query;
      },
      upsert(input: Row | Row[], options: { onConflict: string }) {
        const keys = options.onConflict.split(",");
        run = () =>
          [input].flat().map((row) => {
            const existing = rowsOf(table).find((r) => keys.every((key) => r[key] === row[key]));
            if (existing) return Object.assign(existing, row);
            const created = withDefaults(row);
            rowsOf(table).push(created);
            return created;
          });
        return query;
      },
      update(changes: Row) {
        const matching = run;
        run = () => matching().map((row) => Object.assign(row, changes));
        return query;
      },
      delete() {
        const matching = run;
        run = () => {
          const removed = matching();
          db[table] = rowsOf(table).filter((row) => !removed.includes(row));
          if (table === "teachers") {
            // Mirrors ON DELETE CASCADE in the real schema.
            const ids = new Set(removed.map((row) => row["id"]));
            for (const child of ["schedule_slots", "leaves", "substitutions"]) {
              db[child] = rowsOf(child).filter(
                (row) =>
                  !ids.has(row["teacher_id"]) &&
                  !ids.has(row["absent_teacher_id"]) &&
                  !ids.has(row["sub_teacher_id"]),
              );
            }
          }
          return removed;
        };
        return query;
      },
      then<T>(resolve: (result: Result) => T, reject?: (reason: unknown) => T) {
        return Promise.resolve().then(execute).then(resolve, reject);
      },
    };
    return query;
  }

  const channel = { on: () => channel, subscribe: () => channel };

  return {
    from,
    channel: () => channel,
    removeChannel: async () => "ok",
    auth: {
      getSession: async () => ({ data: { session: current }, error: null }),
      onAuthStateChange(listener: (event: string, next: typeof current) => void) {
        listeners.add(listener);
        return { data: { subscription: { unsubscribe: () => listeners.delete(listener) } } };
      },
      signInWithPassword: async () => {
        setSession("SIGNED_IN", session);
        return { data: session, error: null };
      },
      signOut: async () => {
        setSession("SIGNED_OUT", null);
        return { error: null };
      },
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: session, error: null }),
    },
  };
}
