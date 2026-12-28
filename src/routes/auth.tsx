import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/useSession";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Admin Sign In - Timetable Manager" },
      {
        name: "description",
        content:
          "Authorized admin sign-in to edit teacher timetables, mark leaves and assign substitute periods.",
      },
      { property: "og:title", content: "Admin Sign In - Timetable Manager" },
      {
        property: "og:description",
        content: "Admin access for editing schedules, leaves and substitutions.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

// Access is decided by the user_roles table (see supabase/migrations). Row rules in the
// database enforce it; this check only gives people without a role a clear message.
async function hasTimetableAccess(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .limit(1);
  if (error) throw error;
  return data.length > 0;
}

type Mode = "signin" | "forgot" | "reset-sent" | "new-password";

// The reset email link lands back here with ?reset=1 (our redirectTo) or #...type=recovery (Supabase).
function isRecoveryLink(): boolean {
  return (
    new URLSearchParams(window.location.search).has("reset") ||
    window.location.hash.includes("type=recovery")
  );
}

function AuthPage() {
  const navigate = useNavigate();
  const session = useSession();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  // null until checked on the client, so we never redirect away before knowing.
  const [recovery, setRecovery] = useState<boolean | null>(null);

  useEffect(() => {
    const isRecovery = isRecoveryLink();
    setRecovery(isRecovery);
    if (isRecovery) setMode("new-password");
  }, []);

  useEffect(() => {
    if (session && recovery === false) {
      navigate({ to: "/" });
    }
  }, [session, recovery, navigate]);

  // ── Sign In ──────────────────────────────────────────────────────────────
  const handleSignIn = async () => {
    const trimmed = email.trim();
    if (!trimmed || !password) {
      toast.error("Enter your email and password.");
      return;
    }
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: trimmed,
        password,
      });
      if (error) throw error;
      if (!(await hasTimetableAccess(data.user.id))) {
        await supabase.auth.signOut();
        toast.error("This account has no access yet. Ask an admin to give it a role.");
        return;
      }
      toast.success("Signed in successfully");
      navigate({ to: "/" });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ── Forgot Password ──────────────────────────────────────────────────────
  const handleForgotPassword = async () => {
    const trimmed = email.trim();
    if (!trimmed) {
      toast.error("Enter your admin email address.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: `${window.location.origin}/auth?reset=1`,
      });
      if (error) throw error;
      setMode("reset-sent");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ── Set New Password (after clicking the reset link) ────────────────────
  const handleSetPassword = async () => {
    // Mirrors the server rule in supabase/config.toml.
    if (password.length < 10 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
      toast.error("Use at least 10 characters, with letters and numbers.");
      return;
    }
    if (password !== confirm) {
      toast.error("Passwords don't match.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      // Whoever knew the old password should not stay signed in elsewhere.
      await supabase.auth.signOut({ scope: "others" });
      toast.success("Password updated");
      navigate({ to: "/" });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ── UI ───────────────────────────────────────────────────────────────────
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-border bg-card p-6 shadow-sm">

        {/* Header */}
        <div>
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
            <span className="text-lg">🔐</span>
          </div>
          <h1 className="font-display text-xl font-bold">
            {mode === "forgot"
              ? "Reset password"
              : mode === "reset-sent"
              ? "Check your inbox"
              : mode === "new-password"
              ? "Set a new password"
              : "Admin sign in"}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {mode === "forgot"
              ? "We'll send a reset link to your admin email."
              : mode === "reset-sent"
              ? `If ${email} has an account, a password reset link is on its way. Check your inbox (and spam folder).`
              : mode === "new-password"
              ? session?.user.email
                ? `Choose a new password for ${session.user.email}.`
                : session === undefined
                ? "Checking your reset link…"
                : "Your reset link couldn't be used."
              : "Access is restricted to authorized admins only."}
          </p>
        </div>

        {/* ── Sign In form ── */}
        {mode === "signin" && (
          <>
            <Input
              type="email"
              placeholder="Admin email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Input
              type="password"
              placeholder="Password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSignIn()}
            />
            <Button className="w-full" onClick={handleSignIn} disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
            <button
              type="button"
              className="w-full text-xs text-muted-foreground underline hover:text-foreground transition-colors"
              onClick={() => {
                setPassword("");
                setMode("forgot");
              }}
            >
              Forgot password?
            </button>
          </>
        )}

        {/* ── Forgot Password form ── */}
        {mode === "forgot" && (
          <>
            <Input
              type="email"
              placeholder="Admin email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleForgotPassword()}
            />
            <Button className="w-full" onClick={handleForgotPassword} disabled={busy}>
              {busy ? "Sending…" : "Send reset link"}
            </Button>
            <button
              type="button"
              className="w-full text-xs text-muted-foreground underline hover:text-foreground transition-colors"
              onClick={() => setMode("signin")}
            >
              Back to sign in
            </button>
          </>
        )}

        {/* ── Reset link sent confirmation ── */}
        {mode === "reset-sent" && (
          <>
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-400">
              ✅ Reset link sent! Click the link in your email to set a new password, then sign in here.
            </div>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                setMode("signin");
                setPassword("");
              }}
            >
              Back to sign in
            </Button>
          </>
        )}

        {/* ── New password form (reset link opened) ── */}
        {mode === "new-password" && session && (
          <>
            <Input
              type="password"
              placeholder="New password (10+ characters, letters and numbers)"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Input
              type="password"
              placeholder="Confirm new password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSetPassword()}
            />
            <Button className="w-full" onClick={handleSetPassword} disabled={busy}>
              {busy ? "Saving…" : "Save new password"}
            </Button>
          </>
        )}

        {/* Reset link expired or already used */}
        {mode === "new-password" && session === null && (
          <>
            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-700 dark:text-amber-400">
              This reset link has expired or was already used. Request a new one.
            </div>
            <Button variant="outline" className="w-full" onClick={() => setMode("forgot")}>
              Send a new reset link
            </Button>
          </>
        )}

      </div>
    </main>
  );
}
