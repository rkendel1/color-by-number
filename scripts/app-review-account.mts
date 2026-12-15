// The App Review demo account: makes sure it exists on an instance and can do what a reviewer needs (start a game with
// a friend). Safe to run again: an existing account is signed in and checked, never changed.
//
//   APP_REVIEW_PASSWORD='…' node --import tsx scripts/app-review-account.mts [instance]
//
// The instance defaults to the one the iOS app talks to ("instance" in native/native.json). The e-mail address is
// APP_REVIEW_EMAIL, default app-review@example.com: example.com is reserved (RFC 2606), so no mail can ever reach anyone
// through it, and nobody else can own the address. The password is never written to the repository: give it to App
// Store Connect (App Review Information > Sign-in required). It goes through the same client the iOS app uses.
import { readFileSync } from "node:fs";
import { createNativeClient } from "@feltdb/feltkit/native";
import { api } from "../feltkit/_generated/api";
import { can } from "../shared/rules";

const ROOT = new URL("../", import.meta.url).pathname;
const instance = process.argv[2] ?? (JSON.parse(readFileSync(`${ROOT}native/native.json`, "utf8")) as { instance: string }).instance;
const email = process.env.APP_REVIEW_EMAIL ?? "app-review@example.com";
const password = process.env.APP_REVIEW_PASSWORD ?? "";
if (password.length < 12) throw new Error("Set APP_REVIEW_PASSWORD (at least 12 characters, FeltKit's minimum).");

const memory = new Map<string, string>();
const client = createNativeClient({
  url: instance,
  secureStore: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), deleteItemAsync: async (k) => void memory.delete(k) },
  fetch: globalThis.fetch.bind(globalThis),
});

let created = false;
try {
  await client.signIn({ email, password });
} catch (signInError) {
  try {
    await client.signUp({ email, password, name: "App Review" });
    created = true;
  } catch (signUpError) {
    // The address has an account, so the password given is not its password; or sign-up is closed.
    throw new Error(`Could not sign in (${(signInError as Error).message}) or sign up (${(signUpError as Error).message}) as ${email} on ${instance}.`);
  }
}

const session = await client.session();
const host = !!session.principal && can(session.permissions ?? [], "games.host");
const games = host ? ((await client.query(api.games.list)) as unknown[]) : [];
// A fresh sign-in, as the reviewer will do it on the phone.
await client.signOut();
await client.signIn({ email, password });

console.log(`${created ? "created" : "exists"}: ${email} on ${instance}`);
console.log(`signs in: yes; can start a game: ${host ? "yes" : "NO"}; games: ${games.length}`);
process.exit(host ? 0 : 1);
