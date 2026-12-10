/**
 * "Add your own": choose or take a photo (or a piece exported from Procreate), frame it, pick the detail and save. The
 * screen is the web app's create flow in a WebView (src/studio, built into studio.generated.ts), which runs the whole
 * conversion on the phone with no network. This file gives it the page and stores what it saves.
 *
 * The camera and photo library permission texts in the iOS app come from the expo-image-picker dependency in
 * native.json, which is there for that: the choosing itself is the page's file input.
 */
import { useMemo, useRef, type ComponentRef } from "react";
// @ts-ignore FeltKit's build typecheck cannot see native.json modules (docs/feltkit-gaps.md, G8); `npm run typecheck:native` checks them.
import { WebView } from "react-native-webview";
import type { UserPictureRecord } from "../src/pictures/catalog";
import { importedPictures, savePicture } from "./pictures";
import { isMono } from "./prefs";
import { STUDIO_HTML } from "./studio.generated";

// A made-up address: it gives the page a normal origin for its worker. Nothing is ever loaded from it.
const ORIGIN = "https://studio.invalid/";

type Message = { type: "save"; seq: number; record: UserPictureRecord } | { type: "open"; pictureId: string };

export function ImportStudio({ onDone }: { onDone(pictureId: string): void }) {
  const web = useRef<ComponentRef<typeof WebView>>(null);
  const init = useMemo(() => `window.__studio = ${JSON.stringify({ mono: isMono(), titles: importedPictures().map((p) => p.title) })}; true;`, []);
  const reply = (seq: number, saved: boolean) => web.current?.injectJavaScript(`window.__studioReply(${seq}, ${saved}); true;`);
  return (
    <WebView
      ref={web}
      source={{ html: STUDIO_HTML, baseUrl: ORIGIN }}
      originWhitelist={["https://studio.invalid", "about:*"]}
      onShouldStartLoadWithRequest={(r: { url: string }) => r.url.startsWith(ORIGIN) || r.url === "about:blank"}
      injectedJavaScriptBeforeContentLoaded={init}
      onMessage={(e: { nativeEvent: { data: string } }) => {
        const message = JSON.parse(e.nativeEvent.data) as Message;
        if (message.type === "open") onDone(message.pictureId);
        else if (message.type === "save") savePicture(message.record).then(() => reply(message.seq, true), () => reply(message.seq, false));
      }}
      style={{ flex: 1, backgroundColor: "#f6efe3" }}
    />
  );
}
