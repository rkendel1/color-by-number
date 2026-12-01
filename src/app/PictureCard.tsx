import { loadPage, type Picture } from "../pictures";
import type { PictureStatus } from "../projects/repository";
import { Thumb } from "./Thumb";
import { thumbnailUrl } from "./thumbnail";

export function statusLabel(s: PictureStatus): string {
  return s.kind === "new" ? "New" : s.kind === "completed" ? "Completed" : `${s.percent}% done`;
}

/** A picture to choose: its finished artwork, name, and whether you have started it. */
export function PictureCard({ picture, status, onOpen }: { picture: Picture; status?: PictureStatus; onOpen(): void }) {
  // The status is what is still loading: pictures start drawing once it is known, so the screen's data is never kept waiting.
  return (
    <button className="card picture" onClick={onOpen} aria-label={status ? `${picture.title}. ${statusLabel(status)}` : picture.title} data-picture={picture.id} data-status={status?.kind ?? "loading"}>
      <Thumb make={() => thumbnailUrl(loadPage(picture.id)!, "all")} deps={[picture.id]} width={280} enabled={!!status} />
      <span className="card-title">{picture.title}</span>
      <span className="card-sub">
        {picture.subject}
        {status && <span className={`badge ${status.kind}`}>{statusLabel(status)}</span>}
      </span>
    </button>
  );
}
