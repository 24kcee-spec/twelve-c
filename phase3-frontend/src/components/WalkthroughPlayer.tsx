export function WalkthroughPlayer() {
  return (
    <div className="letterhead overflow-hidden rounded-md border border-line bg-surface shadow-card">
      <div className="border-b border-line px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-mono text-xs uppercase tracking-[0.12em] text-usd">Practical video guide</span>
          <span className="font-mono text-xs text-ink-faint">6 min 36 sec · narrated explanation + live walkthrough</span>
        </div>
        <h2 className="mt-2 font-display text-2xl text-ink sm:text-[1.65rem]">
          Twelve C — Narrated Explanation and Live Walkthrough
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-soft">
          First, follow a narrated explanation of the fictional QPD example.
          Then watch the actual Twelve C Study Mode workflow, including the
          currency treatment, calculation, quarterly schedule and payment ledger.
        </p>
      </div>
      <div className="aspect-video w-full bg-[#14261C]">
        <iframe
          title="Twelve C — Narrated Explanation and Live Walkthrough"
          src="https://share.descript.com/embed/RNpq35twyF5"
          className="h-full w-full border-0"
          loading="lazy"
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
        />
      </div>
      <div className="flex flex-col gap-2 border-t border-line bg-surface-2/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl text-xs leading-relaxed text-ink-faint">
          The demonstration uses fictional information and an illustrative
          2026 rule set. Confirm the rules for the relevant tax year before
          relying on a calculation. Twelve C does not submit returns or make
          payments to ZIMRA.
        </p>
        <a
          href="https://share.descript.com/view/RNpq35twyF5"
          target="_blank"
          rel="noreferrer"
          className="shrink-0 text-xs font-semibold text-usd underline-offset-4 hover:underline"
        >
          Open video separately
        </a>
      </div>
    </div>
  );
}
