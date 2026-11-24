# İstanbul Havası Android

Native Android shell + native resizable home-screen widget for https://istanbulunhavasi.com/.

## Features

- Opens the live website in a WebView, so website-side interface changes do not require a new APK.
- Adds a resizable native Android home-screen widget.
- Uses the same public data routes as the site:
  - `/api/stations/eyupsultan` for MGM 18101 live observations.
  - `/gfs/f72` for expected rain periods and the five-day temperature summary.
- Displays temperature, one-hour rainfall, wind/direction, humidity, rain timing, and five-day highs/lows.
- Supports on-demand refresh and WorkManager's 15-minute periodic schedule.

## Refresh behaviour

Weather data changes on the server independently. New observations and forecast runs do not require reinstalling the APK. Android may defer background work due to Doze mode and battery optimisations; 15 minutes is the minimum periodic WorkManager interval, not a hard real-time guarantee.

Changes to native widget code/layout require an app update. The website UI loaded inside the app can be updated remotely without rebuilding the APK.

## Build

The repository workflow builds an installable debug APK and uploads it as a GitHub Actions artifact.

Local build (with Android SDK 36 and JDK 17+):

```bash
gradle :app:assembleDebug
```
