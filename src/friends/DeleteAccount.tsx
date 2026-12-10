import { useState } from "react";
import { useMutation, useSession } from "@feltdb/feltkit/react";
import { api } from "../../feltkit/_generated/api";
import { DELETE_ACCOUNT_WARNING } from "../../shared/links";

/** Delete the signed-in account and its games. Asks first. */
export function DeleteAccount({ onError }: { onError(error: unknown): void }) {
  const erase = useMutation(api.account.eraseMine);
  const { deleteAccount } = useSession();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!confirm(`Delete your account? ${DELETE_ACCOUNT_WARNING}`)) return;
    setBusy(true);
    try {
      await erase({});
      await deleteAccount();
    } catch (error) {
      onError(error);
      setBusy(false);
    }
  };
  return (
    <button type="button" className="text-link" disabled={busy} onClick={() => void run()}>
      {busy ? "Deleting…" : "Delete account"}
    </button>
  );
}
