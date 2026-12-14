// The app's documents folder, in memory, for the browser harness. Same surface native/ uses (File, Directory, Paths).
const files = new Map<string, Uint8Array>();
const dirs = new Set<string>(["/doc"]);
const urls = new Map<string, string>();
const join = (parent: Directory | string, name: string) => `${typeof parent === "string" ? parent : parent.path}/${name}`.replace(/\/+/g, "/");
const enc = new TextEncoder();
const dec = new TextDecoder();

export class Directory {
  path: string;
  constructor(parent: Directory | string, name?: string) {
    this.path = name ? join(parent, name) : typeof parent === "string" ? parent : parent.path;
  }
  get exists() {
    return dirs.has(this.path);
  }
  create() {
    dirs.add(this.path);
  }
  list(): Array<File | Directory> {
    const out: Array<File | Directory> = [];
    for (const p of files.keys()) if (p.startsWith(this.path + "/") && !p.slice(this.path.length + 1).includes("/")) out.push(new File(p));
    return out;
  }
}

export class File {
  path: string;
  constructor(parent: Directory | string, name?: string) {
    this.path = name ? join(parent, name) : typeof parent === "string" ? parent : parent.path;
  }
  get name() {
    return this.path.split("/").pop()!;
  }
  get exists() {
    return files.has(this.path);
  }
  get size() {
    return files.get(this.path)?.length ?? 0;
  }
  /** A blob: URL, so <Image source={{ uri }}> shows the file as on a phone. */
  get uri() {
    let u = urls.get(this.path);
    if (!u) {
      u = URL.createObjectURL(new Blob([files.get(this.path) as BlobPart]));
      urls.set(this.path, u);
    }
    return u;
  }
  create() {
    files.set(this.path, new Uint8Array());
  }
  delete() {
    files.delete(this.path);
    urls.delete(this.path);
  }
  textSync() {
    return dec.decode(files.get(this.path) ?? new Uint8Array());
  }
  async text() {
    return this.textSync();
  }
  async bytes() {
    return new Uint8Array(files.get(this.path) ?? new Uint8Array());
  }
  async write(content: string | Uint8Array, options?: { encoding?: string }) {
    files.set(this.path, typeof content === "string" ? (options?.encoding === "base64" ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0)) : enc.encode(content)) : content);
    urls.delete(this.path);
  }
  async move(target: File) {
    files.set(target.path, files.get(this.path)!);
    files.delete(this.path);
    urls.delete(target.path);
    this.path = target.path;
  }
}

export const Paths = { document: new Directory("/doc"), cache: new Directory("/cache") };

/** Harness only: put files in place before the app starts. */
export function seedFile(path: string, content: string | Uint8Array) {
  const dir = path.slice(0, path.lastIndexOf("/"));
  dirs.add(dir);
  files.set(path, typeof content === "string" ? enc.encode(content) : content);
}
