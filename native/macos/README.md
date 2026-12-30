# macOS Douyin window

On `hide`, the helper requests WebKit media suspension for the page and its login popup. On `show`, it removes the suspension without issuing a play command. Test a playing and a paused video separately. Repeat hide twice and show once, then check the main window's close button. Verify silence while parked and check whether user pause and mute settings survive.

Requires macOS 14 or later and a graphical login session. Build on macOS with Xcode or the Command Line Tools providing the macOS 14 SDK or later:

```sh
bash native/macos/build.sh
```

The Host directly spawns `native/macos/DouyinView.app/Contents/MacOS/DouyinView`. Keep the bundle intact and do not launch it through Finder or `open`: the Host needs stdin and stdout pipes. The build targets the current architecture by default; set `MACOS_ARCH=arm64` or `MACOS_ARCH=x86_64` to override it.

Local builds are ad hoc signed. To sign with an installed certificate, for example:

```sh
CODESIGN_IDENTITY='Developer ID Application: Example (TEAMID)' bash native/macos/build.sh
```

Certificate builds enable the hardened runtime and request a secure timestamp. The script verifies the signature but does not notarize the bundle. For external distribution, handle notarization and stapling separately. Keep the bundle identifier stable to preserve the WebKit profile namespace.

## Use with official DSH Desktop

Full CI packages include the universal app bundle. For source checkouts, build before packaging or build in the installation the local Host actually loads. The Douyin panel opens a separate macOS window. By default, switching panels parks the window. Returning or clicking **Show Douyin window** brings it back. A nonlocal Host is not supported.

The Host derives a stable UUID from `DSH_DOUYIN_MACOS_PROFILE` in its launch environment, otherwise `DSH_HOME`, otherwise the current user's home. Use distinct explicit keys for different configurations that share a DSH home. The scope is not mapped automatically to DSH profiles. The lock directory lives under `~/Library/Application Support/dsh-douyin/<uuid>`; WebKit manages the actual website data separately. First use requires login; no existing browser cookies are migrated.

After the standalone smoke test, repeat login and playback in DSH, switch panels to check that the same page returns, fully exit Desktop and confirm the helper is gone, then reopen and verify login. Also test a second key and bundle upgrade. On 2026-12-11, the user reported that the macOS native-window tests ran normally. The exact macOS version, architecture and individual test results were not recorded.

## Host contract

The executable takes exactly two arguments: a profile UUID and that profile's absolute lock-directory path. WebKit manages persistent website data for the UUID; the directory passed on the command line holds only the helper's `.douyin-view.lock`. All instances for a profile must use the same lock directory. The helper holds an exclusive lock while running; another instance using that directory exits with `error PROFILE_IN_USE`. Do not remove the lock file while a helper is running. To reuse the login, keep the same UUID and bundle identifier; a different UUID gets a separate WebKit data store.

The helper starts hidden and loads Douyin. Send `show`, `hide`, `reload`, or `close`, one command per line. The main window's close button parks both windows without closing the session. A related login popup shares the original WebKit configuration; closing it does not park the main window. Frame navigation stays on HTTPS Douyin domains (including subdomains) on the default port, with `about:blank` allowed for popup initialization. Media and CDN subresources are not subject to the frame-navigation allowlist.

Stdout is reserved for `ready`, `loaded`, `visibility shown`, `visibility hidden`, `load-error CODE`, `error CODE`, and the final `closed` line. `ready` means the helper accepts commands, not that the site finished loading. EOF or `close` terminates the process.

## Manual smoke test

From a macOS Terminal in a graphical login session, run the binary directly and leave stdin open:

```sh
helper=native/macos/DouyinView.app/Contents/MacOS/DouyinView
profile=8f93c0e2-8634-41fc-a267-d00c6d1e128c
locks="$HOME/Library/Application Support/dsh-douyin-smoke/$profile"
"$helper" "$profile" "$locks"
```

1. Expect `ready`, then `loaded` or a `load-error` if the site cannot load. Type `show` and expect `visibility shown`.
2. Open the Douyin login UI and test login. If it opens a separate window, verify it stays tied to the panel and closes independently. Click the main window's close button; expect `visibility hidden`. Type `show` to bring the window back, `hide` to park it again, and `reload` to check a fresh load result.
3. While the first instance is running, launch the same command in another Terminal. Expect `error PROFILE_IN_USE` and a nonzero exit.
4. Type `close` in the first Terminal and expect `closed` and a zero exit. Relaunch with the same arguments and verify the persisted login. Press Ctrl-D at an empty prompt to test EOF; then try a different UUID and directory to verify isolation.
