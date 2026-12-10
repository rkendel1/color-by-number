import { useEffect, useState, type DependencyList } from "react";
import { useMono } from "./monoPreference";
import { enqueue } from "./thumbQueue";

/** An image that is produced later: a quiet placeholder shows at once, then the picture, without blocking the first paint. */
export function Thumb({ make, deps, width, className, enabled = true }: { make: () => string | null; deps: DependencyList; width?: number; className?: string; enabled?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  const mono = useMono(); // switching black and white redraws every thumbnail
  useEffect(() => {
    if (!enabled) return; // e.g. wait until the data that decides what to show has loaded: data first, pictures after
    const token = { cancelled: false };
    setSrc(null);
    void enqueue(make, token).then((url) => {
      if (!token.cancelled && url) setSrc(url);
    });
    return () => {
      token.cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mono, ...deps]);
  return src ? <img className={className} src={src} alt="" width={width} /> : <span className={`thumb-blank ${className ?? ""}`} aria-hidden="true" />;
}
