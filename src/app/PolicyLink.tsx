import { POLICY_URL } from "../../shared/links";

/** The privacy and user policy, once its address is in shared/links.ts. */
export function PolicyLink({ before = "" }: { before?: string }) {
  if (!POLICY_URL) return null;
  return (
    <>
      {before}
      <a className="text-link" href={POLICY_URL} target="_blank" rel="noreferrer">
        Privacy &amp; user policy
      </a>
    </>
  );
}
