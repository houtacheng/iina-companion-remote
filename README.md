# IINA Companion Remote

An IINA plugin that exposes authenticated playback control and live state over WebSocket, intended for a Bitfocus Companion connection module.

The Companion side is [companion-module-iina-remote](https://github.com/houtacheng/companion-module-iina-remote),
and both are installed together from
https://houtacheng.github.io/companion-module-iina-remote/

## Install

1. Use IINA 1.4.4 or newer on macOS 10.15 or newer.
2. Open the latest `iina-companion-remote-*.iinaplgz` release with IINA.
3. In IINA Settings → Plugins → Companion Remote → Preferences, copy the pairing token.
4. Allow incoming connections for IINA in the macOS firewall prompt.
5. Connect to `ws://<Mac IP address>:19190` from a machine on the same trusted LAN or VPN.

Clients should ask users for the host and port separately. They must add the `ws://` scheme, colon, and IPv6 brackets internally.

Changing the port requires restarting IINA. This release uses unencrypted `ws://`; do not expose the port directly to the public internet.

Version 0.2 can scan a configured media folder and send its file list to Companion. Set **Media Folder** in the plugin preferences, then refresh the media library from Companion.

Version 0.2.1 adds full-screen playback on a selected display. Display numbering follows the order reported by macOS to IINA.

Version 0.3 adds an integer countdown, a reliable playback-finished state, optional close-window-on-finish, and broader playlist, chapter, track, subtitle, video, window, loop, frame, and screenshot controls.

Version 0.4 adds a global controller for multiple IINA player windows. Companion can create or select a
player window, choose its target display, start from the beginning, and select what happens at the end:
keep the window, close it, or loop the file.

Version 0.5 adds an independent Remote Controller window (IINA menu → Open Remote Controller, or
Command-Shift-R), detailed playlist/chapter/track state, and serialized/coalesced messaging for safer
multi-window operation. Playlist navigation now uses IINA's Playlist API with bounds and repeat-press guards.

Version 0.5.1 keeps previous/next controls in compact mode and lets Companion show/hide the Remote
Controller or switch it between full and compact layouts.

Version 0.5.3 activates IINA before showing the Remote Controller, allowing Companion to bring the
controller to the foreground while another macOS application is active.

Version 0.6 adds a customizable IINA-global shortcut for showing or hiding the Remote Controller.
Configure it in the plugin settings using IINA/mpv key-binding syntax, then restart IINA.

Version 0.6.1 replaces manual shortcut text entry with an interactive keyboard shortcut recorder.

Version 0.6.2 prevents WebView shortcuts such as Command-Shift-R from reloading the controller and
keeps the controller visibility state synchronized when its window is closed manually.

Version 0.7 adds playback controls to IINA's macOS Plugin menu: play/pause, stop, previous/next,
seek backward/forward, mute, fullscreen, and Remote Controller visibility.

Version 0.7.1 safely registers ordinary IINA playback windows that do not have a custom global label,
and adds automatic plus manual player discovery for already-open windows.

Version 0.7.2 gives every player a fallback identifier and places playback menu actions in each player
entry, so the macOS menu directly controls the focused IINA window without global registration.

Version 0.7.3 installs player-local menu controls before media initialization and no longer writes mpv
loop/keep-open properties at startup, preventing an early property error from disabling the main entry.

## Browser smoke test

Open `tools/test-client.html` in a browser on the IINA Mac, enter the pairing token, connect, and try the buttons. Some browsers expose IINA's UTF-8 response frames as binary blobs; the future Companion module will handle both binary and text frames.

## Development

With IINA installed:

```sh
/Applications/IINA.app/Contents/MacOS/iina-plugin link .
/Applications/IINA.app/Contents/MacOS/iina-plugin pack .
```

See `PROTOCOL.md` for the wire protocol.
## 分段播放（CUE）

也可以在 IINA 內直接新增段落。開啟本機媒體後，移到起點，在「外掛程式」選單按「增加段落（標記起點）」，再移到終點並按「第 N 段終點（儲存 CUE）」。外掛會建立或附加至同資料夾的 `媒體檔名.副檔名.cue`。標錯起點時，可按「取消段落標記」重新開始。

1. 在瀏覽器開啟 [段落編輯器](tools/cue-editor.html)，填入媒體檔名，例如 `movie.mp4`。
2. 新增需要的段落，輸入開始與結束，例如 `17:10`、`24:14`，或 `1:24:03`、`1:25:50`。
3. 下載 CUE，將 `movie.mp4.cue` 放在 IINA 那台 Mac 上的媒體檔旁邊。編輯器也能匯入 UTF-8 的單檔 CUE。
4. 在 Companion 更新媒體清單，加入「播放指定檔案的段落」。選擇檔案並輸入段落編號，第一段填 `1`。

外掛以 CUE 內的順序選段，到段尾自動暫停。標準 CUE 的 `INDEX 01` 表示開始時間；本編輯器另存 `REM IINA_END`，用於保留段落之間的空隙和獨立結束位置。若匯入的 CUE 沒有這個欄位，段尾取下一段開頭，末段取媒體總長。
