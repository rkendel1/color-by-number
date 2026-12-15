# App Store kit: Color Anything

Everything App Store Connect asks for in the listing, plus a press kit. Text fields are laid out the way
[fastlane deliver](https://docs.fastlane.tools/actions/deliver/) reads them (`metadata/`), so they can be uploaded by
hand or with `fastlane deliver`.

| What | Where | Status |
| --- | --- | --- |
| Name, subtitle, keywords, promotional text, description | `metadata/en-US/*.txt` | Ready; character limits checked (below) |
| Privacy policy URL | `metadata/en-US/privacy_url.txt` | Filled from `shared/links.ts`; **see open items** |
| Support URL | `metadata/en-US/support_url.txt` | The website's Support section (`../site/`); **put in your domain** |
| Marketing URL (optional) | `metadata/en-US/marketing_url.txt` | The website; **put in your domain** |
| Website (one page: features, privacy, support and FAQ) | `../site/` | Ready to host; **put in the support e-mail** (`site/README.md`) |
| Categories | `metadata/primary_category.txt`, `secondary_category.txt` | Entertainment, Graphics & Design (recommendation) |
| Copyright | `metadata/copyright.txt` | **TODO: legal name of the seller** |
| App Review notes and demo account | `metadata/review_information/` | Ready: the account exists on production (below) |
| Screenshots, every size App Store Connect lists (table below) | `screenshots/<slot>-<width>x<height>/` | 8 images per size, ready to upload |
| Landscape promotional images (Product page, Search results) | `promo/<width>x<height>.png` | Ready (table below) |
| All screenshots on one sheet, for review | `screenshots/overview.png` | Not for upload |
| App icon, 1024 × 1024, opaque | `media-kit/logo/app-icon-1024.png` | Same file as `assets/brand/icon.png` (the build already uses it) |
| Press kit: fact sheet, boilerplate, brand | `media-kit/press-kit.md` | Ready |
| Hero banner, social card, logos, device renders | `media-kit/` | Ready |

### Which folder goes where

Upload the folder whose size App Store Connect shows for the slot. Each folder holds the same 8 screens, in order.

| App Store Connect slot | Size (portrait) | Folder |
| --- | --- | --- |
| iPhone 6.9" | 1320 × 2868 | `screenshots/iphone-6.9-1320x2868/` |
| iPhone 6.1" or 6.3" | 1206 × 2622 | `screenshots/iphone-6.3-1206x2622/` |
| iPhone 6.1" or 6.3" | 1179 × 2556 | `screenshots/iphone-6.1-1179x2556/` |
| iPhone, the 7:10 screen | 2007 × 2853 | `screenshots/iphone-2007x2853/` |
| iPhone, the 7:10 screen | 1398 × 2034 | `screenshots/iphone-1398x2034/` |
| iPad 12.9" or 13" | 2064 × 2752 | `screenshots/ipad-13-2064x2752/` |
| iPad 12.9" or 13" | 2048 × 2732 | `screenshots/ipad-12.9-2048x2732/` |

For one slot, upload one of its sizes, not both. Every image was checked for its exact pixel size when it was made
(`compose.mts` stops if one is off by a pixel). Landscape screenshot sizes are not made: the app's screens are shown
upright.

The 6.1"/6.3" and 6.9" sets frame the same captures (the screens have the same 19.5:9 shape). The 7:10 iPhone sizes
come from their own capture at 669 × 951 points, so the app lays itself out for that screen (three columns of pictures,
a wider palette), not a stretched phone.

### Promotional images (landscape)

| App Store Connect slot | Size | File |
| --- | --- | --- |
| Product page | 5244 × 2950 | `promo/5244x2950.png` |
| Product page | 3840 × 1646 | `promo/3840x1646.png` |
| Search results | 5244 × 2950 | `promo/5244x2950.png` (the same file) |
| Search results | 3840 × 2560 | `promo/3840x2560.png` |
| Search results | 1920 × 1280 | `promo/1920x1280.png` |

The name, the line "When you're bored, make something.", three phones (photo page, coloring, a friend's game) on the
brand teal. Nothing that matters is within 5% of an edge.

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
  the app on an iPhone. If anything differs, capture that screen on the Simulator (iPhone 16 Pro Max) and replace the
  raw image in `.feltkit/appstore/raw/iphone-6.9/` (1320 × 2580: the screen without the status bar and home indicator).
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
`compose.mts` writes `screenshots/` (every size in `scripts/appstore/devices.ts`), `promo/`, `media-kit/` and the website's images (`site/assets/`). Change words in `screenshots.json` and run `compose.mts` again.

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

## App Review demo account

Starting a game with a friend needs sign-in, so App Review gets a built-in account on the production instance the app
talks to (`https://color-by-number.fly.dev`, `"instance"` in `native/native.json`).

| | |
| --- | --- |
| E-mail | `app-review@example.com` (in `metadata/review_information/demo_user.txt`) |
| Password | Not in git. It is in `metadata/review_information/demo_password.txt`, which `.gitignore` keeps out, and was given to you in the session that made it |
| Where it goes | App Store Connect > the app > App Review Information > Sign-in required: user name and password |

`example.com` is reserved (RFC 2606): no mail can reach anyone through it and nobody else can own it, so no password reset
or verification can ever be sent for it.

Created and checked on 2026-12-15 with `scripts/app-review-account.mts`, which signs in through the same client the
iOS app uses, signs up only if the account does not exist, and checks that the account can start a game:

```
created: app-review@example.com on https://color-by-number.fly.dev
signs in: yes; can start a game: yes; games: 0
```

To check it again before submitting (or re-create it on a new server, or after someone deleted it):

```bash
APP_REVIEW_PASSWORD='<the password>' node --import tsx scripts/app-review-account.mts
```

A wrong password for an existing account is refused, not reset. If the password is lost, delete the account in the app
(sign in, then About > Delete account) or from the instance's operator tools, then run the script with a
new one.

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

1. **Your domain.** Host `site/`, then put the domain in `metadata/en-US/support_url.txt` and `marketing_url.txt`, and
   the support e-mail address in `site/index.html` (`site/README.md` lists both).
2. **Copyright line.** `metadata/copyright.txt` needs the seller's legal name.
3. **Demo password into App Store Connect** (App Review Information). See "App Review demo account".
4. **Privacy policy.** The links point to stacklive.dev pages (`shared/links.ts`). Check that they name Color Anything
   and describe what it stores (account e-mail, games). Not verified here.
5. **Procreate.** The layered file has been checked as a file but never opened in Procreate (README: "has not been
   tried"). Open one in Procreate on an iPad before the listing promises it; if it does not hold up, change screenshot 6,
   the "One number at a time" paragraph and the website's Procreate answer.
6. **Look at one screenshot on a real iPhone** (see "Two honest limits").

The bundle identifier is `com.coloranything.app` (`native/native.json`); the README's Simulator steps now say the same.

Not made: App Preview videos (886 × 1920 for iPhone, 1200 × 1600 for iPad). They are optional; screenshots alone are
enough to submit.
