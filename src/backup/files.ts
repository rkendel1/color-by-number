/** Browser file handling: a normal download, an optional share sheet where the browser has one, and a plain file input for opening. */
export function downloadBytes(bytes: Uint8Array | Blob, filename: string, type = "application/zip"): void {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser time to start the save before releasing the data.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Can this browser hand the file to the system share sheet (AirDrop, Files, Messages...)? Common on phones, rare on desktops. */
export function canShareFile(bytes: Uint8Array, filename: string, type = "application/zip"): boolean {
  try {
    return typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([bytes as BlobPart], filename, { type })] });
  } catch {
    return false;
  }
}

export async function shareFile(bytes: Uint8Array, filename: string, type = "application/zip"): Promise<boolean> {
  try {
    await navigator.share({ files: [new File([bytes as BlobPart], filename, { type })], title: filename });
    return true;
  } catch (e) {
    if ((e as Error).name === "AbortError") return false; // the person closed the sheet: not an error
    throw e;
  }
}

export async function readFileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}
