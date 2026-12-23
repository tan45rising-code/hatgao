/** Shown the instant a tab is tapped, while the server builds the real page. */
export function PageSkeleton() {
  return (
    // The pulse sits one level in: the outer element already has the fade-in animation.
    <div role="status" aria-label="Loading">
      <div className="animate-pulse motion-reduce:animate-none">
        <div className="mb-6 h-8 w-48 rounded-lg bg-stone-200" />
        <div className="space-y-3">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="h-20 rounded-2xl border border-stone-200 bg-white" />
          ))}
        </div>
      </div>
    </div>
  );
}
