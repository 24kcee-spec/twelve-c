type InPageSection = { id: string; label: string };

export function InPageNavigation({ sections }: { sections: InPageSection[] }) {
  return (
    <nav aria-label="On this page" className="sticky top-16 z-30 -mx-4 mt-6 border-y border-line bg-paper/95 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <span className="hidden shrink-0 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-faint md:block">On this page</span>
        <div className="scrollbar-thin flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          {sections.map((section) => (
            <a key={section.id} href={`#${section.id}`} className="shrink-0 rounded-md border border-line bg-surface px-3 py-1.5 font-mono text-xs text-ink-soft transition duration-150 hover:border-seal hover:text-ink focus-visible:border-seal">
              {section.label}
            </a>
          ))}
        </div>
      </div>
    </nav>
  );
}
