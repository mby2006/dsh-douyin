# Linux Douyin native window (development build)

This helper uses GTK4 and WebKitGTK 6.0. It does not modify DSH. It opens a **separate** window under X11 or Wayland; it does not embed or track the DSH window. On 2026-12-11, the user reported that the Linux native-window tests ran normally. Distribution, architecture, display backend and individual test results were not recorded.

## Build on the target Linux system

Install a C compiler, pkg-config and GTK4/WebKitGTK 6.0 development packages. For example, on distributions that provide these package names:

- Debian/Ubuntu: `build-essential pkg-config libgtk-4-dev libwebkitgtk-6.0-dev`
- Fedora: `gcc pkgconf-pkg-config gtk4-devel webkitgtk6.0-devel`

From the plugin source root:

```sh
pkg-config --modversion gtk4 webkitgtk-6.0
sh native/linux/build.sh
```

The executable must be next to the source in `native/linux/DouyinView` **in the plugin installation loaded by the Host**, not just in an unrelated checkout. Run the script before packaging the plugin or install the built plugin from the local source. The binary is specific to the target architecture and system library ABI. Video playback also depends on the distribution's GStreamer codecs; report the exact packages and versions when testing. No prebuilt Linux binary is supplied by this change.

## Using the plugin

Open Douyin in official DSH Desktop running on the same Linux graphical session as its local Host. The browser-only path is unchanged. The main pane controls the separate window: switching panes hides it and returning shows it; the window's close button hides it and **Show Douyin window** can bring it back without reloading. Showing a window is a request to the compositor, not a guarantee it gains focus on Wayland. An actual helper exit is surfaced by the panel and can be retried.

The helper uses private data under `${XDG_DATA_HOME:-$HOME/.local/share}/dsh-douyin` and cache under `${XDG_CACHE_HOME:-$HOME/.cache}/dsh-douyin`. Use absolute XDG paths. The suffix is a stable hash of `DSH_DOUYIN_LINUX_PROFILE`, when set in the **Host launch environment**, otherwise `DSH_HOME`, otherwise the current user's home. Use a distinct explicit profile key for separate configurations sharing the same DSH home; there is no automatic DSH profile mapping. Changing the key selects a different store and requires a new login. One live helper at a time may own a given store. Browser/Electron cookies are not imported; the first launch requires login, and server session expiration still applies.

## Test without or with Desktop

Run the helper directly from a Linux graphical terminal with dedicated, private test paths:

```sh
native/linux/DouyinView "$HOME/.local/share/dsh-douyin-probe" "$HOME/.cache/dsh-douyin-probe"
```

Enter `show`, scan the login QR, play a video with sound, then enter `close`. Restart the command with the same paths and enter `show`; check whether login survived. `hide` and `reload` exercise the other commands. The process should exit on EOF. The standalone probe does not use the plugin's stored profile.

In DSH repeat this with the official desktop build on X11 and Wayland, confirm switching panes hides/restores the same page, then fully exit DSH and verify the helper terminates before relaunching. Exercise the second profile key separately and check that login is not shared. The Node smoke tests validate the Host/client wiring without claiming a real graphical or media test.
