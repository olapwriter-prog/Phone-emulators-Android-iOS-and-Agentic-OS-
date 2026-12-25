# pixel4a: real Android 13 on an emulated Pixel 4a

Everything for the Pixel 4a emulator lives here:

| Path | What |
|---|---|
| `start.sh` | starts the emulator (`./start.sh --install app.apk` also installs an app) |
| `sdk/emulator/` | Android Emulator 37.3.10 for Apple Silicon |
| `sdk/system-images/android-33/google_apis/arm64-v8a/` | Android 13 image (same version as the real phone) |
| `sdk/platform-tools` | link to `~/Library/Android/sdk/platform-tools` (adb, shared with app builds) |
| `avd/Pixel_4a_API_33.avd/` | the emulated phone: 1080x2340 @ 440 dpi, 6 GB RAM, 4 GB data disk, its storage |
| `logs/` | emulator output |

`sdk/`, `avd/` and `logs/` are large (about 17 GB) and git-ignored. Only this README and
`start.sh` are tracked.

Handy commands once it runs (adb at `sdk/platform-tools/adb`):

    adb -s emulator-5554 emu sms send 9876543210 "Call me back - Mum"   # fake incoming SMS
    adb -s emulator-5554 emu gsm call 9876543210                        # fake incoming call
    adb -s emulator-5554 emu power capacity 15                          # battery to 15%
    adb -s emulator-5554 emu kill                                       # stop it
