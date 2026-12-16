// FeltKit (up to and including 0.6.8) has no way to delete an account, and app code may not touch account records
// (docs/feltkit-gaps.md, G14). The App Store requires it. `node scripts/vendor-feltkit.mjs [version]` takes the
// published package, adds AccountStore.remove, POST /api/auth/delete, client.deleteAccount() and
// useSession().deleteAccount, and writes it to vendor/, which package.json installs. A packaged dependency (not an
// install hook) so that `feltkit deploy` carries it too. Drop this once FeltKit offers deletion.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../", import.meta.url).pathname;
const version = process.argv[2] ?? "0.6.8";
const work = mkdtempSync(join(tmpdir(), "feltkit-"));
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: ["ignore", "pipe", "inherit"] }).toString().trim();
const published = run("npm", ["pack", `@feltdb/feltkit@${version}`, "--silent"], work);
run("tar", ["xzf", published], work);
const dist = join(work, "package/dist/");
const MARK = "/* app patch: delete account */";

function patch(file, anchor, added) {
  const url = join(dist, file);
  const source = readFileSync(url, "utf8");
  if (source.split(anchor).length !== 2) throw new Error(`vendor-feltkit: ${file} no longer matches. FeltKit changed: update scripts/vendor-feltkit.mjs.`);
  writeFileSync(url, source.replace(anchor, () => added + anchor));
}

patch(
  "runtime/accounts.js",
  "    async get(id) {\n        const record = await this.#db.collection(ACCOUNTS_COLLECTION).get(id);",
  `    ${MARK}
    /** Erase an account and release its address. Its sessions are ended by the caller. */
    async remove(id) {
        const record = await this.#collection.get(id);
        if (!record)
            return false;
        const index = await this.#db.collection(ACCOUNT_EMAILS_COLLECTION).get(emailIndexId(record.email));
        await this.#db.transaction({
            operations: [
                { collection: ACCOUNTS_COLLECTION, id, ifVersion: record.__version },
                ...(index && index.accountId === id ? [{ collection: ACCOUNT_EMAILS_COLLECTION, id: emailIndexId(record.email), ifVersion: index.__version }] : []),
            ],
        });
        this.#attempts.clear(\`email:\${record.email}\`);
        return true;
    }
`,
);

patch(
  "server/index.js",
  '        if (pathname === "/api/auth/signout" && method === "POST") {',
  `        ${MARK}
        // Delete your own account. The application erases its own records first.
        if (pathname === "/api/auth/delete" && method === "POST") {
            const { principal } = await identify(request);
            if (!principal || !runtime.accounts || !principal.id.startsWith("acct_"))
                throw new FeltKitError("UNAUTHORIZED", "Sign in to delete your account.");
            await runtime.accounts.remove(principal.id);
            const revoked = await runtime.sessions.revokePrincipal(principal.id);
            runtime.recordAuth("session.revoked", principal, { count: revoked, scope: "all" });
            clearSessionCookie(response);
            return sendJSON(response, 200, { ok: true });
        }
`,
);

patch(
  "client/index.js",
  "    onSessionChange(listener) {\n",
  `    ${MARK}
    async deleteAccount() {
        await this.#post("/api/auth/delete", {});
        this.tokens.set(null);
        this.#csrf = null;
        this.#notifySession();
    }
`,
);
patch("client/index.d.ts", "    signOut(): Promise<void>;\n", `    ${MARK}\n    deleteAccount(): Promise<void>;\n`);
patch("react/hooks.js", "        signOut: () => client.signOut(),\n", `        ${MARK}\n        deleteAccount: () => client.deleteAccount(),\n`);
patch("react/hooks.d.ts", "    signOut(): Promise<void>;\n    refresh(): void;\n", `    ${MARK}\n    deleteAccount(): Promise<void>;\n`);

mkdirSync(join(root, "vendor"), { recursive: true });
const name = `feltdb-feltkit-${version}-delete.tgz`;
const packed = run("npm", ["pack", "--silent", "--ignore-scripts", "--pack-destination", work], join(work, "package"));
renameSync(join(work, packed), join(root, "vendor", name));
rmSync(work, { recursive: true, force: true });
console.log(`✓ vendor/${name}. Install it with: npm install ./vendor/${name}`);
