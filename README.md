# Timetable Manager

[![CI](https://github.com/sarabpreetsoni/timetable-manager/actions/workflows/ci.yml/badge.svg)](https://github.com/sarabpreetsoni/timetable-manager/actions/workflows/ci.yml)

Teacher timetables, leaves and substitutions for a school.

## Try it in one minute

No database or account needed:

```sh
git clone https://github.com/sarabpreetsoni/timetable-manager.git
cd timetable-manager
npm install
npm run demo   # open the address it prints
```

The demo uses fictional teachers and keeps its data in memory, so it resets when you reload the page.

## Features

- Weekly timetable per teacher, with class conflict detection
- Mark leaves and assign free teachers as substitutes
- Day-wise adjustment history (last 7 days) with CSV and PDF export
- Import and export a teacher's timetable as an Excel file
- Role-based access enforced by the database

## Stack

React 19 + TanStack Start (Vite), Tailwind CSS, shadcn/ui, and Supabase (Postgres, Auth, Realtime).

## Setup

1. Create a [Supabase](https://supabase.com) project.
2. In its SQL Editor, run each file in `supabase/migrations/` in filename order.
3. Turn off public sign-up, then add your first user under Authentication > Users.
4. Make that user an admin in the SQL Editor:

   ```sql
   INSERT INTO public.user_roles (user_id, role)
   SELECT id, 'admin' FROM auth.users WHERE email = 'YOUR_ADMIN_EMAIL';
   ```

5. Start the app:

   ```sh
   npm install
   cp .env.example .env   # fill in your Supabase URL and publishable key
   npm run dev            # http://localhost:5173
   ```

## Access

Every table requires an `admin` or `staff` row in `user_roles`. Accounts without a role can sign in to
Supabase but cannot read or change anything.

## Optional: keep a free Supabase project awake

`.github/workflows/supabase-keepalive.yml` runs one small query every 3 days. It stays off until you add
the repository variables `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
