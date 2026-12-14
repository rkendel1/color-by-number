// Browser host for the real native screens (native/App.tsx), for screenshots of the print flow. It mirrors the
// generated .feltkit/native/host.tsx: the same createNativeClient, the same App props. Only the host differs:
// react-native-web instead of iOS, and the documents folder seeded from /fixture/ with a finished picture.
import { AppRegistry, AppState } from "react-native";
import { createNativeClient, FeltKitProvider } from "@feltdb/feltkit/native";
import * as SecureStore from "expo-secure-store";
import { seedFile } from "expo-file-system";
import App from "../../native/App";

const fixture = (await (await fetch("/fixture/files.json")).json()) as Array<{ path: string; text?: string; url?: string }>;
for (const f of fixture) seedFile(f.path, f.text ?? new Uint8Array(await (await fetch(f.url!)).arrayBuffer()));

const client = createNativeClient({ url: location.origin, secureStore: SecureStore, fetch: globalThis.fetch.bind(globalThis), appState: AppState });
await client.session();
const connection = { state: "online" as const, retry() {} };

function Root() {
  return (
    <FeltKitProvider client={client}>
      <App link={null} onLinkHandled={() => {}} url={null} onUrlHandled={() => {}} connection={connection} />
    </FeltKitProvider>
  );
}
AppRegistry.registerComponent("app", () => Root);
AppRegistry.runApplication("app", { rootTag: document.getElementById("root") });
(window as unknown as { __ready: boolean }).__ready = true;
