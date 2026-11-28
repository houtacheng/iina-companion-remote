const SegmentCue = (() => {
  function parse(text) {
    const tracks = [];
    let track;
    let filename;
    for (const line of text.split(/\r?\n/).map((line) => line.trim())) {
      let match;
      if ((match = /^FILE\s+(?:"([^"]+)"|(\S+))\s+\S+$/i.exec(line))) {
        if (filename) throw new Error("請使用單一媒體檔的 CUE");
        filename = match[1] || match[2];
        track = null;
      } else if (/^TRACK\s+\d+\s+\S+$/i.test(line)) {
        track = { title: "", start: null, end: null };
        tracks.push(track);
      } else if (track && (match = /^TITLE\s+"(.*)"$/i.exec(line))) {
        track.title = match[1];
      } else if (track && (match = /^(INDEX\s+01|REM\s+IINA_END)\s+(\d+):([0-5]\d):(\d\d)$/i.exec(line))) {
        if (Number(match[4]) >= 75) throw new Error("CUE 影格必須在 00–74");
        const key = /^INDEX/i.test(match[1]) ? "start" : "end";
        track[key] = Number(match[2]) * 4500 + Number(match[3]) * 75 + Number(match[4]);
      }
    }
    if (!filename) throw new Error("CUE 缺少 FILE");
    tracks.forEach((item, index) => {
      item.end = item.end ?? tracks[index + 1]?.start ?? null;
      if (!Number.isSafeInteger(item.start) || (item.end !== null &&
        (!Number.isSafeInteger(item.end) || item.end <= item.start))) {
        throw new Error(`第 ${index + 1} 段時間有誤`);
      }
    });
    return { filename, tracks };
  }

  function stamp(frames) {
    return [Math.floor(frames / 4500), Math.floor(frames / 75) % 60, frames % 75]
      .map((part) => String(part).padStart(2, "0")).join(":");
  }

  function append(original, filename, number, start, end) {
    if (end <= start) throw new Error("終點必須晚於起點");
    if (/["\r\n]/.test(filename)) throw new Error("媒體檔名含有 CUE 無法表示的字元");
    const separator = original && original.includes("\r\n") ? "\r\n" : "\n";
    const header = original ?? `FILE "${filename}" WAVE`;
    const content = header.replace(/(?:\r?\n)+$/, "") + separator + [
      `  TRACK ${String(number).padStart(2, "0")} AUDIO`,
      `    TITLE "第 ${number} 段"`,
      `    INDEX 01 ${stamp(start)}`,
      `    REM IINA_END ${stamp(end)}`,
      "",
    ].join(separator);
    parse(content);
    return content;
  }

  function remove(original, number) {
    const { tracks } = parse(original);
    if (!Number.isSafeInteger(number) || !tracks[number - 1]) throw new Error("找不到指定段落");
    const newline = original.includes("\r\n") ? "\r\n" : "\n";
    const lines = original.split(/\r?\n/);
    const starts = [];
    lines.forEach((line, index) => {
      if (/^\s*TRACK\s+\d+\s+\S+\s*$/i.test(line)) starts.push(index);
    });
    const start = starts[number - 1];
    const end = starts[number] ?? lines.length;
    const previous = tracks[number - 2];
    const previousNeedsEnd = previous && !lines.slice(starts[number - 2], start)
      .some((line) => /^\s*REM\s+IINA_END\s+/i.test(line));
    const replacement = previousNeedsEnd ? [`    REM IINA_END ${stamp(previous.end)}`] : [];
    lines.splice(start, end - start, ...replacement);
    let index = 0;
    const content = lines.map((line) => line.replace(/^(\s*TRACK\s+)\d+(\s+\S+\s*)$/i,
      (_, prefix, suffix) => prefix + String(++index).padStart(2, "0") + suffix
    )).join(newline).trimEnd() + newline;
    parse(content);
    return content;
  }

  return { parse, stamp, append, remove };
})();

if (typeof module !== "undefined") module.exports = SegmentCue;
