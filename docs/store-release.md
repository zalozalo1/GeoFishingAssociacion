# App Store and Google Play release checklist

The project now contains the in-app and public-policy pieces required for a member-content app:

- Password-confirmed account deletion at **Settings → Delete account**. It removes the account,
  owned content and media from the live service, revokes every session, removes push registrations,
  clears the device cache, and retries failed object-storage cleanup.
- Public policy URLs served by the API deployed for the production build:
  `https://geofishing-api.zalochkheidze.workers.dev/privacy`,
  `https://geofishing-api.zalochkheidze.workers.dev/account-deletion`, and
  `https://geofishing-api.zalochkheidze.workers.dev/terms`.
- A privacy/terms link on registration and in Settings. The terms include UGC rules, reporting and
  moderation; the app already has report and block controls for chat.

Before submitting, deploy the API containing these routes, open each URL in an incognito browser,
and ensure the WhatsApp support contact is monitored. The 30-day backup statement in the policy is
enforced by the Docker backup job's default `--retention-days 30`; apply an equivalent 30-day expiry
rule to any Cloudflare/D1/R2 or off-platform backup process before launch.

## Store-console work (must be completed by the account holder)

1. Create/verify Apple Developer Program and Google Play Console developer accounts. Enter the real
   legal developer name, address, support email/website and required tax/banking details. Replace the
   WhatsApp-only contact in the policy with a monitored support email if the store requires one for
   the chosen developer-account type.
2. In App Store Connect, set the app's privacy-policy URL to `/privacy`, enter `/account-deletion` in
   the account-deletion field, complete App Privacy labels from the policy, complete the age rating,
   provide the reviewer account/instructions for the approval-gated association, and answer export
   compliance based on the final build and legal advice.
3. In Play Console, set the privacy-policy and account-deletion URLs, complete Data safety from the
   policy, complete the content rating, declare the app's account creation/deletion behavior,
   provide reviewer access/instructions, and complete the ads declaration (the current app has no ads).
4. Prepare the required store assets: final 1024×1024 icon, iPhone/iPad and Android phone/tablet
   screenshots from the release build, app title, short/full descriptions, category, support URL and
   promotional graphics where required. Only use screenshots that match the submitted build.
5. Test the signed release build on physical iOS and Android devices: registration, email verification,
   admin approval, password-confirmed deletion, policy links, denied/allowed location and media
   permissions, push notifications, chat reporting/blocking, links, offline/error states and an
   upgrade from the prior production version.

## Build and validation

Run the repository checks from the root, then run Expo checks/builds from `apps/mobile`, after the
production API is live:

```powershell
npm run typecheck
npm run lint
npm run test
Set-Location apps/mobile
npx expo-doctor
npx eas-cli build --platform all --profile production
```

The production EAS profile already creates an Android App Bundle and auto-increments native build
numbers. Upload the resulting `.aab` to Play Console and the iOS archive to App Store Connect only
after the preceding checklist is complete.
