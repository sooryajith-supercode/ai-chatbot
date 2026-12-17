// Grey placeholder rows shown while a list loads, so it doesn't flash "empty" first.
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk-row">
          <div className="sk-line" style={{ width: `${55 - (i % 3) * 12}%` }} />
          <div className="sk-line short" />
        </div>
      ))}
    </div>
  );
}
