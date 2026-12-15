# App Store kit: Color Anything

Everything App Store Connect asks for in the listing, plus a press kit. Text fields are laid out the way
[fastlane deliver](https://docs.fastlane.tools/actions/deliver/) reads them (`metadata/`), so they can be uploaded by
hand or with `fastlane deliver`.

| What | Where | Status |
| --- | --- | --- |
| Name, subtitle, keywords, promotional text, description | `metadata/en-US/*.txt` | Ready; character limits checked (below) |
| Privacy policy URL | `metadata/en-US/privacy_url.txt` | Filled from `shared/links.ts`; **see open items** |
| Support URL | `metadata/en-US/support_url.txt` | **TODO: Apple requires one** |
| Marketing URL (optional) | `metadata/en-US/marketing_url.txt` | The web app; remove it if you would rather not link it |
| Categories | `metadata/primary_category.txt`, `secondary_category.txt` | Entertainment, Graphics & Design (recommendation) |
| Copyright | `metadata/copyright.txt` | **TODO: legal name of the seller** |
| App Review notes and demo account | `metadata/review_information/` | Notes ready; **demo account TODO** |
| iPhone screenshots, 6.9" (1320 × 2868) | `screenshots/iphone-6.9/` | 8 images, ready to upload |
| iPad screenshots, 13" (2064 × 2752) | `screenshots/ipad-13/` | 8 images, ready to upload (required: the app supports iPad) |
| All screenshots on one sheet, for review | `screenshots/overview.png` | Not for upload |
| App icon, 1024 × 1024, opaque | `media-kit/logo/app-icon-1024.png` | Same file as `assets/brand/icon.png` (the build already uses it) |
| Press kit: fact sheet, boilerplate, brand | `media-kit/press-kit.md` | Ready |
| Hero banner, social card, logos, device renders | `media-kit/` | Ready |

App Store Connect scales the 6.9" iPhone set to every smaller iPhone and the 13" iPad set to every iPad, so these two
sets cover every device.

## The listing

| Field | Limit | Text | Length |
| --- | --- | --- | --- |
| Name | 30 | Color Anything | 14 |
| Subtitle | 30 | Calm color by number & photos | 29 |
| Keywords | 100 | coloring,paint,relax,adult,book,page,art,drawing,shade,value,study,mindful,calm,friend,cat,pattern | 98 |
| Promotional text | 170 | Calm color-by-number with no ads and no rush. Color the pictures inside, turn your own photos into pages, or take turns on one picture with a friend. | 149 |
| Description | 4000 | `metadata/en-US/description.txt` | 1,909 |

Keywords leave out words Apple already indexes from the name and subtitle (color, anything, number, photos), and leave
out other companies' trademarks (Procreate is named in the description, where it is a factual statement of
compatibility, not in keywords; App Review Guideline 2.3.7). Other subtitles that fit, if you want to test: "Color by
number, from your photos" (30), "Relaxing color by number" (24).

## Screenshots

In upload order. Captions live in `screenshots.json`.

| # | Headline | What the phone shows |
| --- | --- | --- |
| 1 | When you're bored, make something. | Coloring "Sleepy cat", part-way, palette with counts left |
| 2 | Turn your photos into coloring pages | A page made from a photo by the app's converter, part-colored, beside the photo it came from |
| 3 | Color together, one turn each | A real game with a friend, on your turn, with the app's turn notification |
| 4 | Your gallery, right where you left it | The picture grid: finished, under way and new pictures |
| 5 | See it in light and shade | Black & white mode on "Mountain lake" |
| 6 | Build it up, one number at a time | Build-up view, Send to Procreate and Palette |
| 7 | Patterns, landscapes and one sleepy cat | Coloring "Rosette" |
| 8 | No ads. No streaks. No rush. | A finished picture: "Nice. You made this." |

### How they were made, and what is real

Everything inside the device is the app's own iOS screens (`native/App.tsx` and the rest of `native/`), rendered with
react-native-web by the browser host the print-flow evidence already uses (`scripts/print-flow/`), with the app's own
pictures, engine and converter. Progress is seeded as the app saves it (`progress-<id>.json`). The friend game was
played for real: the phone started it on a FeltKit development server, a second browser joined through the link as
"Maya" with no account, and every turn was checked by the server (`feltkit/games.ts`).

Drawn around the app, not by it: the device frame, the status bar (9:41, signal, battery) and home indicator, the
caption, the "Your photo" card on screenshot 2, and the notification banner on screenshot 3. The banner's words are the
app's own turn notification (`WatchGames` in `native/App.tsx`).

Two honest limits:

- **Not captured on a device or the Simulator.** Fonts are Inter (on iOS the app uses San Francisco, which looks very
  close), and the screens were rendered by react-native-web, not UIKit. Before submitting, compare one screenshot with
  the app on an iPhone. If anything differs, capture that screen on the Simulator at 1320 × 2868 (iPhone 16 Pro Max)
  and replace the raw image; `compose.mts` frames any 1320 × 2580 capture.
- **The "photo" is not a photograph.** The repository has no real photos (the converter was judged on synthetic images,
  see `docs/conversion/`), so screenshot 2 uses the synthetic "flowers" image and the page the real converter made from
  it. A real photo of yours would make a stronger screenshot 2: put it through the app, finish part of it, and capture.

### Regenerate

Needs Node 26 and the generated native project.

```bash
npm run build:ios
```

```bash
node --import tsx scripts/appstore/capture.mts
```

```bash
node --import tsx scripts/appstore/compose.mts
```

`capture.mts` writes the raw screens to `.feltkit/appstore/raw/` (`SCENES=coloring,friend` captures only those);
`compose.mts` writes `screenshots/` and `media-kit/`. Change words in `screenshots.json` and run `compose.mts` again.

## Claims, checked

Every claim in the listing, and where it is true in the code.

| Claim | Where |
| --- | --- |
| No ads | No ad SDK or ad code in `native/` or `src/`; the welcome screen says the same (`native/Onboarding.tsx`) |
| No timers, no streaks | None in the app; README: "no onboarding, no streaks" |
| No account needed to color; coloring works offline | Progress is a file per picture on the device (`native/store.ts`); only "With a friend" talks to a server |
| Every tap is saved | `saveProgress` on every change (`native/store.ts`) |
| Photo, camera or artwork becomes a page on the device; photos stay on the device | `native/Import.tsx` (converter runs in a bundled page with no network); permission texts in `scripts/build-ios.mjs` |
| 3, 5 or 7 shades, 1 darkest; Line work | `src/conversion/values.ts`; README "Shades" |
| Black & white does not change progress | `native/prefs.ts` (a viewing preference) |
| One number at a time, build up, outlines on or off | `native/LayerBar.tsx` |
| Layered file and palette to Procreate | `native/procreate.ts`, `src/export/`; **see open items** |
| Friend plays in a browser with no app or account; up to ten shapes a turn | `docs/play-with-a-friend.md`; `TURN_SIZE` in `shared/friendGame.ts` |
| Starting a game needs a free account | "Sign in to start a game" (`native/App.tsx`) |
| Six starter pictures, as named | `src/pictures/index.ts` |
| Pinch, drag, find button, undo, redo | `native/Board.tsx`; `Fabs` and the header in `native/App.tsx` |
| Delete the account in the app | `native/DeleteAccount.tsx`, reachable from About and "With a friend" |

Deliberately **not** in the listing: prints and gifts. `docs/print-fulfillment/readiness.md` says ordering is not ready
for real customers. When it is, add a screenshot and a description section, and update the privacy answers (below).

## Answers for App Store Connect

**Age rating: 4+.** Answer "None" or "No" throughout. There is no chat or messaging: the only text one person sees from
another is the name a friend types when joining a game they were invited to by link. No web browsing in the app, no
gambling, no contests.

**Price:** Free, no in-app purchases (nothing in the app is sold through Apple).

**App Privacy ("nutrition label")**, for this version, with prints switched off. Nothing is used for tracking, and
nothing is collected from people who only color on their own.

| Data type | Collected for | Linked to the person | Why |
| --- | --- | --- | --- |
| Contact info: Email address | App functionality | Yes | Signing in to start a game with a friend |
| Identifiers: User ID | App functionality | Yes | The account that owns the games |
| User content: Other user content | App functionality | Yes | Games and their turns; the name a friend types |

Photos are **not** collected: they are read only on the device. Turn notifications are local (no push service).

When prints go live, add: Name, Physical address, Email, Phone number (shipping), Purchase history, Photos (the
picture sent to the printer), and Payment info (Stripe), all for app functionality and linked; and update the privacy
policy first (`docs/print-fulfillment/readiness.md`, blocker 6).

## Open items (need you)

1. **Support URL.** Apple requires one. `metadata/en-US/support_url.txt` is a placeholder.
2. **Copyright line.** `metadata/copyright.txt` needs the seller's legal name.
3. **Demo account for App Review.** Starting a game needs sign-in. Create an account on the production server and put
   it in `metadata/review_information/`. Do not commit the real password: enter it in App Store Connect, or keep it out
   of git.
4. **Privacy policy.** The links point to stacklive.dev pages (`shared/links.ts`). Check that they name Color Anything
   and describe what it stores (account e-mail, games). Not verified here.
5. **Procreate.** The layered file has been checked as a file but never opened in Procreate (README: "has not been
   tried"). Open one in Procreate on an iPad before the listing promises it; if it does not hold up, change screenshot 6
   and the "One number at a time" paragraph.
6. **Bundle identifier.** `native/native.json` says `com.coloranything.app`; the README's Simulator steps say
   `com.kendelconsulting.coloranything`. Make sure the identifier in App Store Connect is the one the build uses.
7. **Look at one screenshot on a real iPhone** (see "Two honest limits").

Not made: an App Preview video. It is optional; if you want one, record 15 to 30 seconds of coloring on the Simulator
(`xcrun simctl io booted recordVideo`) at the 6.9" size.
