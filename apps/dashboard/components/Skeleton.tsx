// Grey placeholders shown while something loads, so nothing flashes "empty" or blank first.

/** List rows: a title line and a shorter detail line each. */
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

/** One grey block, e.g. a title, a chart or a tab bar. */
export function SkBox({ height = 12, width = '100%', style }: { height?: number; width?: number | string; style?: React.CSSProperties }) {
  return <div className="sk-line" style={{ height, width, ...style }} aria-hidden="true" />;
}

/** Stat cards (Overview numbers). */
export function StatsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-4" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card"><SkBox height={10} width="60%" /><SkBox height={22} width="40%" style={{ marginTop: 10 }} /></div>
      ))}
    </div>
  );
}

/** Chat bubbles, alternating sides like a real transcript. */
export function ChatSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="chat" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={`sk-bubble ${i % 2 ? 'assistant' : 'user'}`} style={{ width: `${i % 2 ? 62 : 38}%` }} />
      ))}
    </div>
  );
}

/** "Bot is typing" dots. */
export function Typing() {
  return <div className="bubble assistant typing" aria-label="Thinking"><span /><span /><span /></div>;
}

/** Whole-page placeholder: shown while the sign-in check runs, before the real page can render. */
export function PageSkeleton() {
  return (
    <div className="app" aria-busy="true" aria-label="Loading">
      <nav className="sidebar">
        <div className="sk-dark" style={{ width: 110, height: 16, margin: '6px 8px 22px' }} />
        {[70, 90, 60].map((w, i) => <div key={i} className="sk-dark" style={{ width: `${w}%`, height: 12, margin: '12px 8px' }} />)}
      </nav>
      <main className="page">
        <div className="viewhead"><SkBox height={24} width={200} /><SkBox height={12} width="55%" style={{ marginTop: 12 }} /></div>
        <div className="card" style={{ marginTop: 20 }}><Skeleton rows={3} /></div>
      </main>
    </div>
  );
}
