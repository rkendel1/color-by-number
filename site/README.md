# The Color Anything website

One static page, `index.html`, with its images in `assets/`. No build step, no scripts, no external requests: copy this
folder to any static host (the domain's root, or a subfolder) and it works. It is the App Store **Support URL**
(`https://<your domain>/#support`) and the **Marketing URL** (`https://<your domain>/`).

It is served by the app's own server at `https://color-by-number.fly.dev/site/` (vite.config.ts copies this folder into the build),
so `feltkit deploy` publishes it with the app. The support address (randy@stacklive.dev) and the listing's Support and
Marketing URLs (https://color-by-number.fly.dev) are filled in. The web app's footer and the iOS About screen show the
same address, so the Support URL carries a contact.

When the app is live:

3. Replace the "Coming soon to the App Store" button with Apple's official "Download on the App Store" badge
   (from Apple's marketing resources), linked to the listing.
4. Uncomment the `apple-itunes-app` meta tag and put in the App Store id, for Safari's install banner.

The images are made by `scripts/appstore/compose.mts` (with the App Store screenshots); run it again after changing the
app's screens. Every claim on the page is one of the listing's, checked in `appstore/README.md` (Claims, checked).
