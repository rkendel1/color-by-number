import { Fragment } from "react";
import { LEGAL_LINKS, SUPPORT_EMAIL } from "../../shared/links";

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
      {" · "}
      <a className="text-link" href="/site/" target="_blank" rel="noreferrer">
        About
      </a>
      {" · "}
      <a className="text-link" href={`mailto:${SUPPORT_EMAIL}?subject=Color%20Anything`}>
        Support: {SUPPORT_EMAIL}
      </a>
    </span>
  );
}
