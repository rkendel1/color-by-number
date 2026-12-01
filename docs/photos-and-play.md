# Color your photo, beat the clock, and the finish

Three features that make the app personal and playful. All of it runs on the device: no account, no upload, no server.

## Color your photo (`#/create`)

Home and "New picture" both lead to it. Steps ([`src/app/Create.tsx`](../src/app/Create.tsx)):

1. **Choose** a photo from the library or take one (two file inputs; drag-and-drop on a computer).
2. **Frame** it: Whole photo, Square, Landscape, Portrait or Wide, then drag to move and pinch / wheel / slider to zoom
   (up to 6x). Pure geometry in [`crop.ts`](../src/app/crop.ts), tested; the crop never leaves the photo.
3. **Detail**: Simple, Standard or Detailed, with a live preview (coloring page or finished) and the real shape count and
   an estimate of the time to color. Each level is converted in the Web Worker on demand and kept, so switching back is
   instant. **Cancel** stops a conversion at once (the worker is terminated); nothing is saved.
4. **Save**: name it, and the picture opens ready to color.

What is stored (`upicture:<id>`, [`userPictures.ts`](../src/pictures/userPictures.ts)): the conversion document, geometry
and region map, the **original file byte for byte** (never recompressed or altered), and the framing used. It is included
in backups (`pictures/<id>/source.*` plus an optional `crop` field in `picture.json`; older backups simply have none).
Everything about it behaves like a built-in picture.

* **Another version.** A photo picture's menu has "Make another version": it reopens the stored original with the same
  framing so a different detail (or framing) can be chosen. It is saved as a separate picture; the first is untouched, so
  nobody loses colors by changing their mind. Built-in starter pictures are fixed drawings and have one detail level.
* **Delete.** "Your photos" (on New picture) can delete a photo picture. That removes the picture, every project on it and
  the stored original from the device.
* **Offline.** The worker and the 700 KB VTracer WebAssembly are loaded as soon as the screen opens (`warmUpConversion`),
  which also puts them in the service worker's cache for later offline use.

Not covered yet: iPhone Safari (HEIC from the camera is converted to JPEG by iOS when picked through the file input, but this
is untested on a device), very large originals (a 12-megapixel decode is ~48 MB of memory), and listing many photo pictures
(each record includes its original, so a long library reads a lot of data: moving the original to its own key is the fix).

## Beat the clock

An optional countdown for one picture ([`engine/countdown.ts`](../src/engine/countdown.ts), tested without a DOM):

* Menu → **Beat the clock** → **Relaxed / Steady / Quick** (6 / 4 / 2.5 seconds per remaining region, 1 minute to 1 hour).
* The clock **starts on your first colored region**, so opening a picture never costs time, and it **pauses** while a menu
  or dialog is open or the app is hidden. Finishing a color adds **4 seconds**.
* It is a game, not a test: **running out costs nothing**. The clock shows how far over you are (amber, never red, no buzz)
  and you keep coloring.
* Finishing earns **1-3 stars** (half the time left or more = 3, a fifth = 2, otherwise 1, even when late) and the result
  card shows the time. Undoing the last fill reopens the clock. "Try again" restarts it with the same pace.
* State is saved with the project (`challenge:<projectId>`, removed with it). It is not part of backups: a restored project
  simply has no clock.

## The finish

When the last region is colored ([`ui/celebrate.ts`](../src/ui/celebrate.ts), [`ui/controller.ts`](../src/ui/controller.ts)):

1. The view eases to the whole picture, then the picture **paints itself again, one color at a time in palette order**
   (the numbers on the page), each color sweeping across in painting order, with sparkles where colors land. 3-7 seconds
   however large the page is.
2. A burst of sparkles and confetti, a **shimmer** of light across the page and a short vibration where supported.
3. The result card (stars when played against the clock) and **Watch it come to life** to see it again at any time.

Tap the picture to skip. With "reduce motion" set the replay is replaced by a brief shimmer. The replay is presentation
only; the person's saved progress is never touched.

## Evidence

`npm run e2e` runs this flow in real Chrome against the production build (`scripts/e2e-create.mts`, 25 checks: choose,
frame, detail, cancel, save, byte-identical original, color, clock, celebrate, another version, delete). Screenshots in
`docs/evidence/create-*.png` and `clock-*.png` use a synthetic fixture, never a real photo.

## Sharing and export

Every place a picture can leave the app opens the same sheet ([`ShareSheet.tsx`](../src/app/ShareSheet.tsx)): the finished
panel's **Share** button, the workspace menu's **Share or save…**, a **Share** button on every picture in My artwork, and
the picture list in Backup & Restore.

What can be shared:

* **Picture** (or **So far** while unfinished): the artwork rendered from the page data at 2400 px, never a screenshot.
* **Coloring page**: the blank numbered outlines plus a color key (each number, its color and its name), 2400 px wide, to
  print or send to a friend to color.
* **Animation**: the finished picture painting itself color by color with sparkles, recorded offscreen as a short video
  (MP4 where the browser can record it, otherwise WebM). Offered only for a finished picture and only where the browser can
  record a canvas.

What can be done with it (each shown only if this browser supports it, decided in [`share.ts`](../src/app/share.ts)):

* **Share…**: the system share sheet with the file (AirDrop, Messages, Mail, Files, other apps; on phones and in Safari, Chrome on Android/Windows/ChromeOS).
* **Save to device**: a normal download. The main button where there is no share sheet.
* **Copy image**: onto the clipboard, to paste into a message or document.
* **Print**: the print dialog with just the image (images only).

The file is rendered when the sheet opens or the format changes, so Share is a single tap on the preview (phones only allow
sharing straight from a tap). Closing the share sheet is not treated as an error. The backup ZIP keeps its own Save / Share
buttons in Backup & Restore. `npm run e2e` includes `scripts/e2e-share.mts` (14 checks, with a recording stand-in for the
system sheet).

Not tested: a real iPhone or Android share sheet, printing to paper, and the MP4 on a phone (Chrome on a Mac recorded
MP4 and WebM; Safari's recorder differs).
