import { Fragment } from "react";
import { LEGAL_LINKS } from "../../shared/links";

/** Privacy policy, terms and user privacy, as quiet links. */
export function LegalLinks({ before = "" }: { before?: string }) {
  return (
    <span data-testid="legal-links">
      {LEGAL_LINKS.map((l, i) => (
        <Fragment key={l.url}>
          {i === 0 ? before : " · "}
          <a className="text-link" href={l.url} target="_blank" rel="noreferrer">
            {l.label}
          </a>
        </Fragment>
      ))}
    </span>
  );
}
