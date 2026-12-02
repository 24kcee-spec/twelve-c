"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Logo } from "@/components/ui";
import { useAuth } from "@/lib/auth-context";

function StudyContent() {
  const { user, loading, studyError, startStudySession } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isExpiredNotice = searchParams.get("expired") === "1";
  const [slowStart, setSlowStart] = useState(false);

  useEffect(() => {
    if (!loading && user?.is_study_guest) {
      router.replace("/dashboard");
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (!loading || studyError || user?.is_study_guest) {
      setSlowStart(false);
      return;
    }
    const timer = setTimeout(() => setSlowStart(true), 6000);
    return () => clearTimeout(timer);
  }, [loading, studyError, user]);

  const pausedOnExpired = isExpiredNotice && !loading && !user?.is_study_guest && !studyError;
  const showConnecting = !studyError && !user?.is_study_guest && !pausedOnExpired;

  return (
    <main className="flex min-h-screen flex-col bg-paper">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
          <Link href="/" aria-label="Twelve C home">
            <Logo />
          </Link>
          <Link href="/" className="text-sm text-ink-soft transition hover:text-ink">
            Back to Twelve C
          </Link>
        </div>
      </header>

      <section className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-6 py-16">
        <p className="font-mono text-xs uppercase tracking-[0.16em] text-usd">
          Twelve C · Research access
        </p>
        <h1 className="mt-3 font-display text-3xl text-ink sm:text-4xl">
          {pausedOnExpired ? "Your research session expired" : "Opening your Twelve C study session"}
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-ink-soft">
          No registration, email address or password is required. You will use the
          same Twelve C dashboard and features as a normal account. Businesses,
          calculations, payments and other study entries are saved through the
          Twelve C API for this anonymous session.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-ink-soft">
          Use only the fictional information and figures supplied for the study.
          Do not enter real client, taxpayer or personal information.
        </p>

        {pausedOnExpired && (
          <div className="mt-8 rounded-lg border border-danger/30 bg-danger-soft p-4">
            <p className="text-sm text-danger" role="alert">
              Your previous research session could not be refreshed or expired. Start a new research
              session below, or log in with an account to keep work across devices.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button variant="primary" onClick={() => void startStudySession()}>
                Start new research session
              </Button>
              <Link href="/login" className="text-sm font-medium text-ink-soft underline-offset-4 hover:underline">
                Log in with an account
              </Link>
            </div>
          </div>
        )}

        {showConnecting && (
          <div className="mt-8 space-y-2" role="status">
            <div className="flex items-center gap-3 text-sm text-ink-faint">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-usd" />
              Connecting to Twelve C…
            </div>
            {slowStart && (
              <p className="text-xs text-ink-faint">
                The API server may be waking up from sleep. This can take up to 30 seconds on first visit.
              </p>
            )}
          </div>
        )}

        {user?.is_study_guest && !studyError && (
          <div className="mt-8 flex items-center gap-4">
            <Link href="/dashboard">
              <Button variant="primary">Open dashboard</Button>
            </Link>
            <span className="text-xs text-ink-faint">Redirecting automatically…</span>
          </div>
        )}

        {studyError && (
          <div className="mt-8 rounded-lg border border-danger/30 bg-danger-soft p-4">
            <p className="text-sm text-danger" role="alert">{studyError}</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button variant="primary" onClick={() => void startStudySession()}>
                Retry connection
              </Button>
              <Link href="/" className="text-sm text-ink-soft underline-offset-4 hover:underline">
                Return home
              </Link>
            </div>
          </div>
        )}
      </section>
      <footer className="border-t border-line px-6 py-5 text-center text-xs text-ink-faint">
        National University of Science and Technology · usability evaluation
      </footer>
    </main>
  );
}

export default function StudyPage() {
  return (
    <Suspense fallback={null}>
      <StudyContent />
    </Suspense>
  );
}
