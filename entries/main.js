/* global iina, setInterval, setTimeout */

const { core, event, file, global, menu, mpv, playlist, preferences, console } = iina;
const { parse: parseCue, stamp: cueStamp, append: appendCue, remove: removeCue } = require("./cue.js");
let cueDraft = null;
let cueEndMenuItem;
let cueStatus = "";
let cueSegments = [];
let cuePlaybackMenuIndex = null;
let cueModeMenuItem;

function refreshCueSegments() {
  const path = safeRead(() => mpv.getString("path"), "");
  cueSegments = [];
  try {
    if (path && path.startsWith("/") && file.exists(`${path}.cue`)) {
      const cue = parseCue(file.read(`${path}.cue`));
      if (cue.filename !== path.split("/").pop()) throw new Error("CUE 的 FILE 與目前媒體不符");
      cueSegments = cue.tracks.map((track, index) => ({ number: index + 1, title: track.title, start: track.start }));
    }
  } catch (error) {
    console.warn(`無法顯示 CUE 段落：${String(error)}`);
  }
  if (cuePlaybackMenuIndex === null) return;
  try {
    while (menu.items().length > cuePlaybackMenuIndex) menu.removeAt(cuePlaybackMenuIndex);
    const item = menu.item("播放 CUE 段落", null, { enabled: cueSegments.length > 0 });
    item.addSubmenuItem(menu.item("播放／繼續段落", cueMenuAction(() => runCommand("segment_resume", {}))));
    item.addSubmenuItem(menu.item("暫停段落", cueMenuAction(() => runCommand("segment_pause", {}))));
    const loopMenu = menu.item("段落循環方式");
    for (const [mode, label] of [["none", "播完暫停"], ["single", "單段循環"], ["playlist", "清單循環"]]) {
      loopMenu.addSubmenuItem(menu.item(label, () => runCommand("segment_loop", { mode }),
        { selected: mode === segmentLoopMode }));
    }
    item.addSubmenuItem(loopMenu);
    const deletion = menu.item("刪除 CUE 段落", null, { enabled: cueSegments.length > 0 });
    const expectedUrl = safeRead(() => core.status.url, "");
    for (const segment of cueSegments) {
      item.addSubmenuItem(menu.item(`段落 ${segment.number}`, cueMenuAction(() => {
        if (mpv.getString("path") !== path) throw new Error("媒體已切換，請重新選擇段落");
        runCommand("play_segment", { path, segment: segment.number });
      })));
      const choice = menu.item(`段落 ${segment.number}`);
      choice.addSubmenuItem(menu.item(`確認刪除段落 ${segment.number}`, cueMenuAction(() => {
        deleteCueSegment({ segment: segment.number, start: segment.start, expectedUrl });
      })));
      deletion.addSubmenuItem(choice);
    }
    menu.addItem(item);
    menu.addItem(deletion);
    menu.forceUpdate();
  } catch (error) {
    console.warn(`無法更新 CUE 選單：${String(error)}`);
  }
}

function deleteCueSegment(args) {
  if (cueDraft) throw new Error("請先儲存或取消目前的段落標記");
  if (pendingSegment || activeSegment !== null) throw new Error("請先讓目前的段落播放結束或停止");
  if (args.expectedUrl !== core.status.url) throw new Error("媒體已切換，請重新選擇段落");
  const { path } = cuePosition();
  const cuePath = `${path}.cue`;
  const original = file.read(cuePath);
  const cue = parseCue(original);
  const number = Number(args.segment);
  if (cue.filename !== path.split("/").pop() || cue.tracks[number - 1]?.start !== args.start) {
    throw new Error("CUE 已變更，請重新選擇要刪除的段落");
  }
  const content = removeCue(original, number);
  file.write(cuePath, content);
  if (file.read(cuePath) !== content) throw new Error("無法確認 CUE 已儲存");
  finishedSegmentEnd = null;
  refreshCueSegments();
  cueStatus = `已刪除段落 ${number}`;
  core.osd(cueStatus);
}

function cuePosition() {
  const path = mpv.getString("path");
  const seconds = mpv.getNumber("time-pos");
  if (!path || !path.startsWith("/") || !file.exists(path) ||
      !Number.isFinite(seconds) || seconds < 0 || core.status.idle) {
    throw new Error("請先開啟本機音訊或影片");
  }
  return { path, frames: Math.round(seconds * 75) };
}

function cueMenuAction(action, reportFailure = false) {
  return () => {
    try { action(); }
    catch (error) {
      cueStatus = error.message || String(error);
      core.osd(cueStatus);
      if (reportFailure) throw error;
    }
  };
}

function beginCueSegment() {
  if (cueDraft) throw new Error("請先標記目前段落的終點，或取消標記");
  const { path, frames } = cuePosition();
  const filename = path.split("/").pop();
  const cuePath = `${path}.cue`;
  const original = file.exists(cuePath) ? file.read(cuePath) : null;
  const cue = original === null ? null : parseCue(original);
  if (cue && cue.filename !== filename) throw new Error("CUE 的 FILE 與目前媒體不符");
  const tracks = cue ? cue.tracks : [];
  if (tracks.length && frames <= tracks[tracks.length - 1].start) {
    throw new Error("新增段落的起點須晚於上一段的起點");
  }
  cueDraft = { path, filename, cuePath, original, start: frames, number: tracks.length + 1 };
  cueEndMenuItem.title = `第 ${cueDraft.number} 段終點（儲存 CUE）`;
  cueStatus = `已標記第 ${cueDraft.number} 段起點 ${cueStamp(frames)}`;
  core.osd(cueStatus);
}

function clearCueDraft() {
  cueDraft = null;
  if (cueEndMenuItem) cueEndMenuItem.title = "標記段落終點（儲存 CUE）";
}

function saveCueSegment() {
  if (!cueDraft) throw new Error("請先按「增加段落」");
  const { path, frames } = cuePosition();
  const draft = cueDraft;
  if (path !== draft.path) throw new Error("請返回標記起點的媒體檔");
  const current = file.exists(draft.cuePath) ? file.read(draft.cuePath) : null;
  if (current !== draft.original) throw new Error("CUE 已變更，請取消並重新標記起點");
  const content = appendCue(current, draft.filename, draft.number, draft.start, frames);
  file.write(draft.cuePath, content);
  if (file.read(draft.cuePath) !== content) throw new Error("無法確認 CUE 已儲存");
  clearCueDraft();
  refreshCueSegments();
  cueStatus = `第 ${draft.number} 段已儲存 ${cueStamp(draft.start)} – ${cueStamp(frames)}`;
  core.osd(cueStatus);
}

function cancelCueSegment() {
  clearCueDraft();
  cueStatus = "已取消段落標記";
  core.osd(cueStatus);
}
let pendingSegment = null;
let activeSegment = null;
let finishedSegmentEnd = null;
let segmentLoopMode = "none";

function startSegment(segment) {
  const duration = core.status.duration;
  const end = segment.end ?? duration;
  if (!Number.isFinite(end) || end <= segment.start ||
      (Number.isFinite(duration) && end > duration + 1 / 75)) {
    throw new Error("段落超出媒體長度，或末段缺少結束時間");
  }
  playbackFinished = false;
  finishedSegmentEnd = null;
  mpv.command("seek", [String(segment.start), "absolute+exact"]);
  activeSegment = Math.min(end, duration ?? end);
  core.resume();
  monitorSegment(segment);
}

function finishSegment() {
  const end = activeSegment;
  if (end === null) return;
  activeSegment = null;
  if (segmentLoopMode !== "none") {
    const next = segmentLoopMode === "single" ? segmentRequest.number
      : segmentRequest.number % segmentRequest.count + 1;
    try {
      runCommand("play_segment", { path: segmentRequest.path, segment: next });
      return;
    } catch (error) {
      cueStatus = error.message || String(error);
      core.osd(cueStatus);
    }
  }
  finishedSegmentEnd = end;
  core.pause();
  mpv.command("seek", [String(end), "absolute+exact"]);
  publishState();
}

function monitorSegment(segment) {
  setTimeout(() => {
    if (segment !== segmentRequest || activeSegment === null) return;
    if (safeRead(() => mpv.getFlag("seeking"), false)) {
      monitorSegment(segment);
      return;
    }
    const position = safeRead(() => mpv.getNumber("time-pos"), null);
    if (Number.isFinite(position) && position >= activeSegment) finishSegment();
    else monitorSegment(segment);
  }, 30);
}

let segmentRequest = null;

let playbackFinished = false;
let seekToStartOnNextFile = false;
let endBehavior = "hold";
let playbackMode = "auto_next";
let commandQueue = [];
let commandQueueActive = false;
let lastPlaylistNavigation = 0;
const playerKey = `player-${Date.now()}-${Math.random().toString(36).slice(2)}`;
let mainMenuStatus = null, mainMenuSignature = "";
let details = { audioTracks: [], subtitleTracks: [], playlistItems: [], chapters: [], screens: [], videoInfo: "" };

function installMainMenu() {
  menu.addItem(menu.separator());
  mainMenuStatus = menu.item("目前視窗：外掛已載入", null, { enabled:false });
  menu.addItem(mainMenuStatus);
  cueModeMenuItem = menu.item("目前模式：檔案模式", null, { enabled:false });
  menu.addItem(cueModeMenuItem);
  cueEndMenuItem = menu.item("標記段落終點（儲存 CUE）", cueMenuAction(saveCueSegment));
  [
    menu.item("增加段落（標記起點）", cueMenuAction(beginCueSegment)),
    cueEndMenuItem,
    menu.item("取消段落標記", cueMenuAction(cancelCueSegment)),
    menu.item("播放／暫停", () => runCommand("toggle_play_pause", {})),
    menu.item("停止", () => runCommand("stop", {})),
    menu.item("上一個", () => runCommand("playlist_previous", {})),
    menu.item("下一個", () => runCommand("playlist_next", {})),
    menu.item("後退 10 秒", () => runCommand("seek_relative", { seconds:-10 })),
    menu.item("前進 10 秒", () => runCommand("seek_relative", { seconds:10 })),
    menu.item("靜音／取消靜音", () => runCommand("toggle_mute", {})),
    menu.item("切換全螢幕", () => runCommand("toggle_fullscreen", {}))
  ].forEach((item) => menu.addItem(item));
  cuePlaybackMenuIndex = menu.items().length;
}

try { installMainMenu(); } catch (error) { console.warn(`Companion Remote menu setup failed: ${String(error)}`); }

function randomToken() {
  let value = "";
  for (let index = 0; index < 6; index += 1) {
    value += Math.random().toString(36).slice(2);
  }
  return value.slice(0, 40);
}

function getToken() {
  let token = String(preferences.get("token") || "").trim();
  if (!token) {
    token = randomToken();
    preferences.set("token", token);
    preferences.sync();
  }
  return token;
}


const mediaExtensions = {
  "3g2": true, "3gp": true, "aac": true, "aiff": true, "alac": true,
  "ape": true, "avi": true, "flac": true, "flv": true, "m2ts": true,
  "m4a": true, "m4v": true, "mkv": true, "mov": true, "mp3": true,
  "mp4": true, "mpeg": true, "mpg": true, "mts": true, "ogg": true,
  "ogv": true, "opus": true, "ts": true, "wav": true, "webm": true,
  "wma": true, "wmv": true,
};

function mediaLibrary() {
  const folder = String(preferences.get("mediaFolder") || "").trim();
  if (!folder) return { folder: "", files: [], error: null };
  try {
    const entries = file.list(folder, { includeSubDir: preferences.get("scanSubfolders") !== false });
    const files = entries
      .filter((entry) => {
        if (entry.isDir) return false;
        const extension = String(entry.filename).split(".").pop().toLowerCase();
        return mediaExtensions[extension] === true;
      })
      .slice(0, 2000)
      .map((entry) => {
        // IINA's file.list() returns paths rooted at the folder passed to it
        // (for example "/movie.mp4"), not necessarily absolute filesystem paths.
        const listedPath = String(entry.path || entry.filename || "");
        const absolutePath = listedPath.indexOf(`${folder}/`) === 0
          ? listedPath
          : `${folder.replace(/\/$/, "")}/${listedPath.replace(/^\/+/, "")}`;
        return {
          label: absolutePath.slice(folder.replace(/\/$/, "").length + 1),
          path: absolutePath,
        };
      })
      .sort((left, right) => left.label.localeCompare(right.label));
    return { folder, files, error: null };
  } catch (error) {
    return { folder, files: [], error: String(error && error.message ? error.message : error) };
  }
}

function resolveOpenTarget(value) {
  const target = String(value || "").trim();
  const folder = String(preferences.get("mediaFolder") || "").trim().replace(/\/$/, "");
  if (!folder || !target.startsWith("/") || target.indexOf(`${folder}/`) === 0) return target;

  // Version 0.3.0 sent paths such as "/movie.mp4" to Companion. Keep existing
  // buttons working by matching that legacy value against the current library.
  const candidate = `${folder}/${target.replace(/^\/+/, "")}`;
  const knownFile = mediaLibrary().files.some((entry) => entry.path === candidate);
  return knownFile ? candidate : target;
}

function finiteNumber(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new Error(`${name} must be a finite number`);
  }
  return number;
}

function safeRead(read, fallback) {
  try {
    const value = read();
    return value === undefined ? fallback : value;
  } catch (_error) {
    return fallback;
  }
}

function safeOn(eventName, handler) {
  try { event.on(eventName, handler); }
  catch (error) { console.warn(`Companion Remote event '${eventName}' unavailable: ${String(error)}`); }
}

function refreshDetails() {
  const audioTracks = safeRead(() => core.audio.tracks, []).map((track) => ({ id: track.id, label: track.formattedTitle || track.title || track.lang || `Audio ${track.id}`, language: track.lang || "", codec: track.codec || "" }));
  const subtitleTracks = safeRead(() => core.subtitle.tracks, []).map((track) => ({ id: track.id, label: track.formattedTitle || track.title || track.lang || `Subtitle ${track.id}`, language: track.lang || "", codec: track.codec || "" }));
  const videoTracks = safeRead(() => core.video.tracks, []);
  const video = videoTracks.find((track) => track.id === safeRead(() => core.video.id, null)) || videoTracks[0] || {};
  details = {
    audioTracks,
    subtitleTracks,
    playlistItems: safeRead(() => playlist.list(), []).map((item, index) => ({ id: index, label: item.title || String(item.filename || "").split("/").pop() || `項目 ${index + 1}`, filename: item.filename || "", isPlaying: item.isPlaying === true })),
    chapters: safeRead(() => core.getChapters(), []).map((item, index) => ({ id: index, title: item.title || `章節 ${index + 1}`, time: item.start || 0 })),
    screens: safeRead(() => core.window.screens, []).map((screen, index) => ({ id: index + 1, label: screen.name || `螢幕 ${index + 1}`, frame: screen.frame })),
    videoInfo: [video.demuxW && video.demuxH ? `${video.demuxW}×${video.demuxH}` : "", video.demuxFPS ? `${Number(video.demuxFPS).toFixed(2)} fps` : "", video.codec || ""].filter(Boolean).join(" · "),
  };
}

function setPlaybackMode(mode) {
  playbackMode = ["none", "single", "auto_next", "playlist_loop", "shuffle"].indexOf(String(mode)) >= 0 ? String(mode) : "auto_next";
  mpv.set("loop-file", playbackMode === "single" ? "inf" : "no");
  mpv.set("loop-playlist", playbackMode === "playlist_loop" ? "inf" : "no");
  mpv.set("keep-open", playbackMode === "none" ? "always" : "yes");
  if (playbackMode === "shuffle") mpv.command("playlist-shuffle", []);
}

function currentState() {
  const position = safeRead(() => core.status.position, null);
  const duration = safeRead(() => core.status.duration, null);
  const paused = safeRead(() => core.status.paused, true);
  const idle = safeRead(() => core.status.idle, true);
  const playlistPosition = safeRead(() => mpv.getNumber("playlist-pos"), -1);
  const playlistCount = safeRead(() => mpv.getNumber("playlist-count"), 0);
  const segmentEnd = activeSegment ?? (paused ? finishedSegmentEnd : null);
  const segmentDuration = segmentEnd === null ? 0 : segmentEnd - segmentRequest.start;
  const segmentElapsed = segmentDuration <= 0 ? 0 : activeSegment === null
    ? segmentDuration
    : Math.max(0, Math.min(segmentDuration, (position ?? segmentRequest.start) - segmentRequest.start));

  return {
    playback: idle ? "idle" : paused ? "paused" : "playing",
    segmentPlayback: !idle && segmentDuration > 0 ? {
      number: segmentRequest.number,
      elapsed: segmentElapsed,
      duration: segmentDuration,
      remainingSeconds: Math.ceil(segmentDuration - segmentElapsed),
    } : null,
    cueEditor: { segment: cueDraft ? cueDraft.number : null, status: cueStatus, segments: cueSegments, loopMode: segmentLoopMode },
    paused,
    idle,
    position,
    duration,
    remaining:
      position !== null && duration !== null ? Math.max(0, duration - position) : null,
    remainingSeconds:
      playbackFinished ? 0 : position !== null && duration !== null ? Math.max(0, Math.ceil(duration - position)) : null,
    playbackFinished,
    progress:
      position !== null && duration > 0 ? Math.max(0, Math.min(100, position / duration * 100)) : null,
    speed: safeRead(() => core.status.speed, 1),
    volume: safeRead(() => core.audio.volume, 0),
    muted: safeRead(() => core.audio.muted, false),
    title: safeRead(() => core.status.title, ""),
    url: safeRead(() => core.status.url, ""),
    fullscreen: safeRead(() => core.window.fullscreen, false),
    pip: safeRead(() => core.window.pip, false),
    ontop: safeRead(() => core.window.ontop, false),
    playlistPosition,
    playlistCount,
    chapter: safeRead(() => mpv.getNumber("chapter"), -1),
    chapterCount: safeRead(() => mpv.getNumber("chapters"), 0),
    audioTrack: safeRead(() => core.audio.id, null),
    videoTrack: safeRead(() => core.video.id, null),
    subtitleTrack: safeRead(() => core.subtitle.id, null),
    secondSubtitleTrack: safeRead(() => core.subtitle.secondID, null),
    audioDelay: safeRead(() => core.audio.delay, 0),
    subtitleDelay: safeRead(() => core.subtitle.delay, 0),
    subtitleVisible: safeRead(() => mpv.getFlag("sub-visibility"), true),
    loopFile: safeRead(() => mpv.getString("loop-file"), "no"),
    loopPlaylist: safeRead(() => mpv.getString("loop-playlist"), "no"),
    endBehavior,
    playbackMode,
    filename: safeRead(() => mpv.getString("filename"), ""),
    ...details,
    timestamp: Date.now(),
  };
}

function publishState() {
  try {
    const state = currentState();
    const modeTitle = state.segmentPlayback ? "目前模式：段落模式" : "目前模式：檔案模式";
    if (cueModeMenuItem && cueModeMenuItem.title !== modeTitle) cueModeMenuItem.title = modeTitle;
    const label = safeRead(() => global.getLabel(), "") || state.title || state.filename || "IINA 播放視窗";
    global.postMessage("player-state", { playerKey, label, state });
    refreshMainMenu(state);
  } catch (error) {
    console.warn(`Companion Remote state publish failed: ${String(error && error.message ? error.message : error)}`);
  }
}

function refreshMainMenu(state) {
  if (!mainMenuStatus) return;
  const label = String(state.title || state.filename || "尚未載入媒體");
  const signature = `${label}|${state.idle ? "0" : "1"}`;
  if (signature === mainMenuSignature) return;
  mainMenuSignature = signature;
  mainMenuStatus.title = `目前視窗：${label}`;
  menu.forceUpdate();
}

function requireString(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value;
}

function enterFullscreenOnScreen(screenNumber) {
  const screens = core.window.screens;
  const index = Math.trunc(finiteNumber(screenNumber, "screen")) - 1;
  if (index < 0 || index >= screens.length) {
    throw new Error(`Screen ${index + 1} is not available; detected ${screens.length} screen(s)`);
  }
  const target = screens[index];
  const moveAndEnter = () => {
    const frame = target.frame;
    const inset = 40;
    core.window.frame = {
      x: frame.x + inset,
      y: frame.y + inset,
      width: Math.max(320, frame.width - inset * 2),
      height: Math.max(180, frame.height - inset * 2),
    };
    setTimeout(() => { core.window.fullscreen = true; }, 350);
  };
  if (core.window.fullscreen) {
    core.window.fullscreen = false;
    setTimeout(moveAndEnter, 900);
  } else {
    moveAndEnter();
  }
}

function runCommand(command, args) {
  if (["play", "toggle_play_pause", "seek_absolute", "seek_relative", "set_position_percent"].includes(command)) {
    finishedSegmentEnd = null;
  }
  if (["open", "stop", "close_window", "playlist_play", "playlist_next", "playlist_previous"].includes(command)) {
    pendingSegment = null;
    activeSegment = null;
    finishedSegmentEnd = null;
  }
  switch (command) {
    case "segment_exit":
      pendingSegment = null;
      activeSegment = null;
      finishedSegmentEnd = null;
      break;
    case "segment_loop":
      if (!["none", "single", "playlist"].includes(args.mode)) throw new Error("無效的段落循環方式");
      segmentLoopMode = args.mode;
      refreshCueSegments();
      break;
    case "segment_resume":
      if (activeSegment !== null) core.resume();
      else {
        const path = safeRead(() => mpv.getString("path"), "");
        const number = segmentRequest?.path === path ? segmentRequest.number : 1;
        runCommand("play_segment", { path, segment: number });
      }
      break;
    case "segment_pause":
      if (activeSegment !== null) core.pause();
      break;
    case "cue_delete_segment":
      cueMenuAction(() => deleteCueSegment(args), true)();
      break;
    case "cue_mark_start":
      cueMenuAction(beginCueSegment, true)();
      break;
    case "cue_mark_end":
      cueMenuAction(saveCueSegment, true)();
      break;
    case "cue_cancel":
      cueMenuAction(cancelCueSegment)();
      break;
    case "play_segment": {
      const currentPath = safeRead(() => mpv.getString("path"), "");
      if (args.path === undefined && args.expectedUrl !== core.status.url) {
        throw new Error("媒體已切換，請重新選擇段落");
      }
      const path = args.path === undefined ? currentPath : resolveOpenTarget(requireString(args.path, "path"));
      if (!path || !path.startsWith("/") || !file.exists(path)) throw new Error("找不到本機媒體檔");
      const { filename, tracks } = parseCue(file.read(`${path}.cue`));
      if (filename !== path.split("/").pop()) throw new Error("CUE 的 FILE 必須與媒體檔名相同");
      const index = Number(args.segment);
      const track = Number.isSafeInteger(index) && index > 0 ? tracks[index - 1] : null;
      if (!track) throw new Error("找不到指定段落");
      const segment = { path, number: index, count: tracks.length, start: track.start / 75, end: track.end === null ? null : track.end / 75 };
      pendingSegment = null;
      activeSegment = null;
      finishedSegmentEnd = null;
      segmentRequest = segment;
      seekToStartOnNextFile = false;
      if (mpv.getString("path") === path && !core.status.idle) startSegment(segment);
      else {
        pendingSegment = segment;
        core.open(path);
        setTimeout(() => { if (pendingSegment === segment) pendingSegment = null; }, 15000);
      }
      break;
    }
    case "play":
      core.resume();
      break;
    case "pause":
      core.pause();
      break;
    case "toggle_play_pause":
      core.status.paused ? core.resume() : core.pause();
      break;
    case "stop":
      core.stop();
      break;
    case "close_window":
      mpv.command("quit", []);
      break;
    case "frame_step":
      mpv.command("frame-step", []);
      break;
    case "frame_back_step":
      mpv.command("frame-back-step", []);
      break;
    case "screenshot":
      mpv.command("screenshot", [String(args.mode || "subtitles")]);
      break;
    case "seek_relative":
      core.seek(finiteNumber(args.seconds, "seconds"), args.exact === true);
      break;
    case "seek_absolute":
      core.seekTo(Math.max(0, finiteNumber(args.seconds, "seconds")));
      break;
    case "set_position_percent": {
      const percent = Math.max(0, Math.min(100, finiteNumber(args.percent, "percent")));
      const duration = core.status.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error("Current media has no known duration");
      }
      pendingSegment = null;
      activeSegment = null;
      finishedSegmentEnd = null;
      core.seekTo(duration * percent / 100);
      break;
    }
    case "set_volume":
      core.audio.volume = Math.max(0, Math.min(200, finiteNumber(args.volume, "volume")));
      break;
    case "set_mute":
      core.audio.muted = args.muted === true;
      break;
    case "toggle_mute":
      core.audio.muted = !core.audio.muted;
      break;
    case "set_speed":
      core.setSpeed(Math.max(0.01, Math.min(100, finiteNumber(args.speed, "speed"))));
      break;
    case "playlist_next":
      if (Date.now() - lastPlaylistNavigation < 300) break;
      lastPlaylistNavigation = Date.now();
      if (safeRead(() => mpv.getNumber("playlist-count"), 0) > 0 && safeRead(() => mpv.getNumber("playlist-pos"), -1) < safeRead(() => mpv.getNumber("playlist-count"), 0) - 1) playlist.playNext();
      break;
    case "playlist_previous":
      if (Date.now() - lastPlaylistNavigation < 300) break;
      lastPlaylistNavigation = Date.now();
      if (safeRead(() => mpv.getNumber("playlist-count"), 0) > 0 && safeRead(() => mpv.getNumber("playlist-pos"), -1) > 0) playlist.playPrevious();
      break;
    case "playlist_play":
      playlist.play(Math.max(0, Math.trunc(finiteNumber(args.index, "index")) - 1));
      break;
    case "playlist_add":
      playlist.add(requireString(args.url, "url"));
      break;
    case "playlist_remove":
      playlist.remove(Math.max(0, Math.trunc(finiteNumber(args.index, "index")) - 1));
      break;
    case "playlist_clear":
      mpv.command("playlist-clear", []);
      break;
    case "playlist_shuffle":
      mpv.command("playlist-shuffle", []);
      break;
    case "play_chapter":
      core.playChapter(Math.max(0, Math.trunc(finiteNumber(args.chapter, "chapter")) - 1));
      break;
    case "set_loop_file":
      mpv.set("loop-file", String(args.mode || "no"));
      playbackMode = String(args.mode || "no") === "inf" ? "single" : "auto_next";
      break;
    case "set_loop_playlist":
      mpv.set("loop-playlist", String(args.mode || "no"));
      playbackMode = String(args.mode || "no") === "inf" ? "playlist_loop" : "auto_next";
      break;
    case "set_playback_mode":
      setPlaybackMode(args.mode);
      break;
    case "ab_loop":
      mpv.command("ab-loop", []);
      break;
    case "set_track": {
      const id = Math.trunc(finiteNumber(args.id, "id"));
      const type = String(args.trackType);
      if (type === "audio") core.audio.id = id;
      else if (type === "video") core.video.id = id;
      else if (type === "subtitle") core.subtitle.id = id;
      else if (type === "second_subtitle") core.subtitle.secondID = id;
      else throw new Error("Unknown track type");
      break;
    }
    case "set_delay": {
      const seconds = finiteNumber(args.seconds, "seconds");
      if (args.trackType === "audio") core.audio.delay = seconds;
      else if (args.trackType === "subtitle") core.subtitle.delay = seconds;
      else throw new Error("Unknown delay type");
      break;
    }
    case "set_subtitle_visibility":
      mpv.set("sub-visibility", args.enabled === true);
      break;
    case "set_rotation":
      mpv.set("video-rotate", Math.trunc(finiteNumber(args.degrees, "degrees")));
      break;
    case "set_aspect":
      mpv.set("video-aspect-override", requireString(args.aspect, "aspect"));
      break;
    case "set_video_adjustment": {
      const allowed = { brightness: true, contrast: true, gamma: true, saturation: true, hue: true };
      const property = String(args.property);
      if (!allowed[property]) throw new Error("Unsupported video adjustment");
      mpv.set(property, finiteNumber(args.value, "value"));
      break;
    }
    case "set_minimized":
      core.window.miniaturized = args.enabled === true;
      break;
    case "show_sidebar":
      core.window.sidebar = args.sidebar === "none" ? null : String(args.sidebar);
      break;
    case "show_osd":
      core.osd(requireString(args.message, "message"));
      break;
    case "set_auto_close_on_end":
      endBehavior = args.enabled === true ? "close" : "hold";
      break;
    case "set_end_behavior":
      endBehavior = ["hold", "close", "loop"].indexOf(String(args.behavior)) >= 0 ? String(args.behavior) : "hold";
      if (endBehavior === "loop") setPlaybackMode("single");
      else if (playbackMode === "single") setPlaybackMode("auto_next");
      break;
    case "set_fullscreen":
      core.window.fullscreen = args.enabled === true;
      break;
    case "toggle_fullscreen":
      core.window.fullscreen = !core.window.fullscreen;
      break;
    case "fullscreen_on_screen":
      enterFullscreenOnScreen(args.screen);
      break;
    case "set_pip":
      core.window.pip = args.enabled === true;
      break;
    case "set_ontop":
      core.window.ontop = args.enabled === true;
      break;
    case "open":
      seekToStartOnNextFile = args.startFromBeginning === true;
      core.open(resolveOpenTarget(requireString(args.url, "url")));
      break;
    default:
      throw new Error(`Unsupported command: ${command}`);
  }
}

function handleCommand(message) {
  try {
    runCommand(message.command, message.args || {});
    setTimeout(() => global.postMessage("player-result", { playerKey, type: "command_result", requestId: message.requestId || null, ok: true, state: currentState() }), 20);
  } catch (error) {
    console.warn(`Companion Remote command failed: ${error}`);
    setTimeout(() => global.postMessage("player-result", { playerKey, type: "command_result", requestId: message.requestId || null, ok: false, error: String(error && error.message ? error.message : error), state: currentState() }), 20);
  }
}

function drainCommands() {
  commandQueueActive = false;
  const message = commandQueue.shift();
  if (message) handleCommand(message);
  if (commandQueue.length) { commandQueueActive = true; setTimeout(drainCommands, 25); }
}
global.onMessage("player-command", (message) => {
  if (message.targetPlayerKey && message.targetPlayerKey !== playerKey) return;
  commandQueue.push(message);
  if (!commandQueueActive) { commandQueueActive = true; setTimeout(drainCommands, 0); }
});
global.onMessage("player-discovery", () => { refreshDetails(); publishState(); });
safeOn("iina.window-did-close", () => global.postMessage("player-closed", { playerKey }));

[
  "mpv.pause.changed",
  "mpv.volume.changed",
  "mpv.mute.changed",
  "mpv.speed.changed",
  "mpv.end-file",
  "iina.window-fs.changed",
  "iina.pip.changed",
].forEach((eventName) => safeOn(eventName, publishState));

safeOn("iina.file-started", () => {
  activeSegment = null;
  finishedSegmentEnd = null;
  playbackFinished = false;
  if (seekToStartOnNextFile) {
    seekToStartOnNextFile = false;
    setTimeout(() => {
      core.seekTo(0);
      core.resume();
    }, 100);
  }
  publishState();
});

safeOn("iina.file-loaded", () => {
  const segment = pendingSegment;
  pendingSegment = null;
  if (segment && safeRead(() => mpv.getString("path"), "") === segment.path) {
    try { startSegment(segment); }
    catch (error) { core.pause(); console.warn(String(error)); }
  }
  refreshDetails();
  refreshCueSegments();
  publishState();
});
safeOn("mpv.track-list.changed", () => { refreshDetails(); publishState(); });
safeOn("mpv.playlist-count.changed", () => { refreshDetails(); publishState(); });

safeOn("mpv.eof-reached.changed", () => {
  if (!safeRead(() => mpv.getFlag("eof-reached"), false)) return;
  if (activeSegment !== null) {
    finishSegment();
    return;
  }
  if (finishedSegmentEnd !== null) return;
  playbackFinished = true;
  publishState();
  if (endBehavior === "close") {
    setTimeout(() => mpv.command("quit", []), 1000);
  }
});

const configuredInterval = Number(preferences.get("stateInterval"));
const stateInterval = Number.isFinite(configuredInterval)
  ? Math.max(250, Math.min(5000, configuredInterval))
  : 500;
setInterval(publishState, stateInterval);

refreshDetails();
refreshCueSegments();
publishState();
