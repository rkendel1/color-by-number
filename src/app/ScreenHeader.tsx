import { navigate } from "./router";

export function ScreenHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="screen-head">
      <button className="back" onClick={() => (history.length > 1 ? history.back() : navigate({ name: "home" }))} aria-label="Back">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m15 5-7 7 7 7" />
        </svg>
      </button>
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <button className="home-link" onClick={() => navigate({ name: "home" })}>
        Home
      </button>
    </header>
  );
}
