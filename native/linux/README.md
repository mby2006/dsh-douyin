# Linux Douyin native window

On `hide`, the helper mutes both the main WebView and any open login popup. On `show`, each recovers its previous mute setting. Video time can advance while muted. The CI test in `test/linux-media.c` checks both mute flags under Xvfb. For a real audio check, try hide twice and show once with a playing video, then repeat with a muted video. The original sound setting should survive both cases.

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

The Host checks `native/linux/<arch>/DouyinView` first (x64 or arm64 in a full CI package), then `native/linux/DouyinView` for a local build. Build in the plugin installation loaded by the Host when using a source checkout. The binary is specific to the target architecture and system library ABI. Playback also depends on the distribution's GStreamer codecs.

## Using the plugin

WebKitGTK needs permission to start its sandbox. If startup fails with `bwrap: setting up uid map: Permission denied`, check the distribution's Bubblewrap and AppArmor policies with the system administrator. See [Ubuntu's user namespace restrictions](https://documentation.ubuntu.com/release-notes/24.04/#unprivileged-user-namespace-restrictions). The CI test uses a temporary policy for its test executable on restricted runners. Installing the plugin leaves system policy unchanged.

Open Douyin in official DSH Desktop running on the same Linux graphical session as its local Host. The browser-only path is unchanged. The main pane controls the separate window: switching panes hides it and returning shows it; the window's close button hides it and **Show Douyin window** can bring it back without reloading. Showing a window is a request to the compositor, not a guarantee it gains focus on Wayland. An actual helper exit is surfaced by the panel and can be retried.

The helper uses private data under `${XDG_DATA_HOME:-$HOME/.local/share}/dsh-douyin` and cache under `${XDG_CACHE_HOME:-$HOME/.cache}/dsh-douyin`. Use absolute XDG paths. The suffix is a stable hash of `DSH_DOUYIN_LINUX_PROFILE`, when set in the **Host launch environment**, otherwise `DSH_HOME`, otherwise the current user's home. Use a distinct explicit profile key for separate configurations sharing the same DSH home; there is no automatic DSH profile mapping. Changing the key selects a different store and requires a new login. One live helper at a time may own a given store. Browser/Electron cookies are not imported; the first launch requires login, and server session expiration still applies.

## Test without or with Desktop

Run the helper directly from a Linux graphical terminal with dedicated, private test paths:

```sh
native/linux/DouyinView "$HOME/.local/share/dsh-douyin-probe" "$HOME/.cache/dsh-douyin-probe"
```

Enter `show`, scan the login QR, play a video with sound, then enter `close`. Restart the command with the same paths and enter `show`; check whether login survived. `hide` and `reload` exercise the other commands. The process should exit on EOF. The standalone probe does not use the plugin's stored profile.

In DSH repeat this with the official desktop build on X11 and Wayland, confirm switching panes hides/restores the same page, then fully exit DSH and verify the helper terminates before relaunching. Exercise the second profile key separately and check that login is not shared. The Node smoke tests validate the Host/client wiring without claiming a real graphical or media test.
