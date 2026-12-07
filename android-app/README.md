# Diamantino Analytics — Android 1.1.1

Android application shell for the complete Diamantino Analytics dashboard. It opens the canonical production dashboard (`https://diamantino-analytics.vercel.app/`) inside Android WebView so the three web dashboard areas, real GA4 + GoatCounter data, campaign breakdowns, locations, 7/30/90-day filters, refresh, loading/error states and responsive layout remain the single source of truth.

## Security
- The Vercel dashboard remains protected by Vercel SSO.
- No GoatCounter token, GA4 service-account credential, Vercel bypass secret or native API key is embedded in the APK.
- HTTPS only; cleartext traffic, file access and mixed content are disabled.
- Only the production dashboard and Vercel authentication hosts stay inside WebView; unrelated links open externally.

## Build
Requires JDK 17, Android SDK Platform 35, Build Tools 35.0.0 and Gradle 8.9+.

```bash
gradle assembleDebug
```

This is a WebView-based Android app, not a fully native reimplementation. This preserves the complete maintained dashboard rather than creating a reduced duplicate.
