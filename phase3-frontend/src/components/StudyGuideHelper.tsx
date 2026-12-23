"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const STORAGE_KEY = "twelveC:studyGuideChecklist:v1";

interface StudyStep {
  id: string;
  label: string;
  detail: string;
}

const STUDY_STEPS: StudyStep[] = [
  {
    id: "task-1",
    label: "Open Study Mode",
    detail: "Anonymous research session — use only fictional figures.",
  },
  {
    id: "task-2",
    label: "Add fictional business",
    detail:
      "Mthunzi Office Supplies (Pvt) Ltd — STUDY · Company/Trust (25%) · Standard QPD · ZIMRA Registered = Yes · Rate 26.80 ZiG/USD.",
  },
  {
    id: "task-3",
    label: "Create New QPD",
    detail: "Tax year 2026 · Quarter QPD 3 · Rate 26.80 ZiG/USD.",
  },
  {
    id: "task-4",
    label: "Enter annualised figures",
    detail:
      "Sales: USD 40,000 / ZiG 1,072,000 · Cost of sales: USD 16,000 / ZiG 428,800 · Salaries: USD 4,000 / ZiG 107,200 · Leave others at 0.",
  },
  {
    id: "task-5",
    label: "Calculate & check 50% rule",
    detail:
      "50.0% USD share → Currency of Trade. Profit: USD 20,000 / ZiG 536,000 · Annual tax+AIDS: USD 5,150 / ZiG 138,020 · QPD 3 cum. (65%): USD 3,347.50 / ZiG 89,713.00.",
  },
  {
    id: "task-6",
    label: "Record fictional payment",
    detail:
      "Date 25 Sep 2026 · USD 1,000.00 · Ref STUDY-PRN-001 (illustrative ledger entry only).",
  },
  {
    id: "task-7",
    label: "Review balance & W1–W4",
    detail:
      "Confirm balance USD 2,347.50 / ZiG 89,713.00, W4 TaRMS working paper, Reconciliation and History tabs.",
  },
  {
    id: "task-8",
    label: "Complete evaluation form",
    detail: "Return to your research form to record your responses (no real client or tax details).",
  },
];

function loadCheckedIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = new Set(STUDY_STEPS.map((s) => s.id));
    return parsed.filter((id): id is string => typeof id === "string" && valid.has(id));
  } catch {
    return [];
  }
}

export function StudyGuideHelper() {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setChecked(loadCheckedIds());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(checked));
    } catch {
      // Ignore storage quota/privacy mode failures
    }
  }, [checked, hydrated]);

  function toggleStep(id: string) {
    setChecked((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  function resetChecklist() {
    setChecked([]);
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
  }

  const doneCount = checked.length;
  const totalCount = STUDY_STEPS.length;

  return (
    <div className="shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="study-guide-checklist-panel"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-seal/35 bg-surface/90 px-2.5 py-0.5 text-[11px] font-medium text-ink transition hover:border-seal hover:bg-surface"
      >
        <span>Mthunzi checklist</span>
        <span className="font-mono text-[10px] tabular-nums text-usd">
          {doneCount}/{totalCount}
        </span>
        <svg
          viewBox="0 0 12 12"
          width="10"
          height="10"
          fill="none"
          aria-hidden="true"
          className={`text-ink-faint transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        >
          <path
            d="M2.5 4.5L6 8l3.5-3.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <section
          id="study-guide-checklist-panel"
          aria-label="Mthunzi Study Mode walkthrough checklist"
          className="absolute left-0 right-0 top-full z-50 border-b border-line bg-paper/98 px-4 py-3 shadow-card backdrop-blur sm:px-6"
        >
          <div className="mx-auto max-w-7xl">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-2.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">
                  Mthunzi Office Supplies (Pvt) Ltd — STUDY
                </p>
                <p className="mt-0.5 text-[11px] text-ink-faint">
                  Fictional 2026 QPD 3 case · Tasks 1–8 · Progress saved in this browser tab only.
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px]">
                <Link
                  href="/tutorial#walkthrough"
                  onClick={() => setOpen(false)}
                  className="font-medium text-usd underline-offset-2 hover:underline"
                >
                  Open walkthrough →
                </Link>
                {doneCount > 0 && (
                  <button
                    type="button"
                    onClick={resetChecklist}
                    className="font-medium text-ink-faint transition hover:text-ink"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="font-medium text-ink-soft transition hover:text-ink"
                >
                  Hide
                </button>
              </div>
            </div>

            <ol className="mt-2.5 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {STUDY_STEPS.map((step, index) => {
                const isDone = checked.includes(step.id);
                return (
                  <li key={step.id} className="min-w-0">
                    <label className="flex cursor-pointer items-start gap-2 rounded px-1.5 py-1 transition hover:bg-surface/80">
                      <input
                        type="checkbox"
                        checked={isDone}
                        onChange={() => toggleStep(step.id)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-seal"
                      />
                      <span className="min-w-0 text-[11px] leading-snug">
                        <span
                          className={`font-semibold ${isDone ? "text-ink-faint line-through" : "text-ink"}`}
                        >
                          {index + 1}. {step.label}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] text-ink-soft">
                          {step.detail}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ol>

            <p className="mt-2.5 border-t border-line/70 pt-2 text-[10px] text-ink-faint">
              No personal data is stored by this checklist (browser session only). Use fictional data only — STUDY-PRN-001 is illustrative and not a real ZIMRA remittance.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
