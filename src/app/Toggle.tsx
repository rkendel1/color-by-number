export function Toggle({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set(v: boolean): void }) {
  return (
    <button className="toggle" role="switch" aria-checked={on} onClick={() => set(!on)}>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <i aria-hidden="true" />
    </button>
  );
}
