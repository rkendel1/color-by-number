import { useState } from "react";
import { reach } from "./pictureLink";
import { copyText } from "./share";

/**
 * Send a link with whatever this browser has: copy, the system share menu, or a message, e-mail or WhatsApp draft. The
 * link is also shown, so it can be selected by hand when nothing else works. Nothing is sent until the person taps.
 */
export function LinkActions({ url, title, text }: { url: string; title: string; text: string }) {
  const [note, setNote] = useState<string | null>(null);
  const canShare = typeof navigator.share === "function";
  const message = `${text} ${url}`;
  const where = reach(new URL(url).hostname);

  const copy = async () => {
    try {
      await copyText(url);
      setNote("Link copied. Paste it anywhere.");
    } catch {
      setNote("Couldn't copy here. Select the link and copy it.");
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title, text, url });
      setNote("Shared.");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setNote("Couldn't open the share menu. Copy the link instead.");
    }
  };

  return (
    <div className="link-actions" data-testid="link-actions">
      <input className="invite-link" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Link" data-testid="invite-link" />
      <div className="link-main">
        <button className="primary" onClick={() => void copy()} data-testid="link-copy">
          Copy link
        </button>
        {canShare && (
          <button className="primary" onClick={() => void share()} data-testid="link-share">
            Share link…
          </button>
        )}
      </div>
      <div className="link-via">
        <a href={`sms:?&body=${encodeURIComponent(message)}`} data-testid="link-sms">
          Text
        </a>
        <a href={`mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(message)}`} data-testid="link-email">
          Email
        </a>
        <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" data-testid="link-whatsapp">
          WhatsApp
        </a>
      </div>
      {note && (
        <p className="muted" role="status" data-testid="link-note">
          {note}
        </p>
      )}
      {where !== "anywhere" && (
        <p className="muted" data-testid="link-local">
          This link only works {where === "this-computer" ? "on this computer" : "on your own network"}. Put the app on a public address to send it to anyone.
        </p>
      )}
    </div>
  );
}
