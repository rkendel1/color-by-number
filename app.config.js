// The iOS app is not started from this folder: FeltKit generates its Expo project in .feltkit/native. Without this,
// `npx expo start` here fails with "Unable to resolve ../../App".
throw new Error("\n\nStart the iOS app with:  npm run start:ios\n(first time, or after native changes:  npm run build:ios -- --compile)\n");
