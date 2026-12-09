/**
 * Subtitle formats (Step 11, web-only).
 *
 * Pure parse / serialise for `.srt` and `.vtt`, plus the shared
 * `CaptionSegment` shape the rest of the AI step works with. All
 * times are integer microseconds (spec rule 1). A segment's text
 * keeps its line breaks (`\n`) so a parse → serialise round-trip
 * is lossless; converting to a timeline Text clip joins the lines
 * with a space instead (the Step 10 text engine draws one line).
 *
 * Parsers are forgiving about what players actually write:
 * - SRT: optional numeric index lines, `,` or `.` millisecond
 *   separator, CRLF or LF, blank-line separated blocks.
 * - VTT: `WEBVTT` header (with or without trailing text), `NOTE`
 *   comments, cue identifiers, cue settings after the timestamp
 *   (`--> … align:start`), `HH:MM:SS.mmm` and `MM:SS.mmm` times.
 * Anything that does not parse as a cue is skipped, never fatal —
 * the caller reports how many cues were read.
 */

/** One caption cue. Times are integer microseconds. */
export interface CaptionSegment {
  /** Timeline start, integer microseconds. */
  startUs: number;
  /** Timeline end, integer microseconds. Always > startUs. */
  endUs: number;
  /** Cue text; lines joined with `\n` (see module header). */
  text: string;
}

/** A parsed subtitle file: its cues, in file order. */
export interface ParsedSubtitles {
  segments: CaptionSegment[];
  /** Lines that looked like cues but could not be parsed. */
  skipped: number;
}

const SRT_TIME = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/;
const VTT_TIME = /^(?:(\d{1,2}):)?(\d{2}):(\d{2})\.(\d{3})$/;

/** `HH:MM:SS,mmm` / `HH:MM:SS.mmm` → microseconds, or null. */
export function parseSrtTimestamp(text: string): number | null {
  const match = SRT_TIME.exec(text.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4]);
  if (minutes >= 60 || seconds >= 60) return null;
  return ((hours * 3600 + minutes * 60 + seconds) * 1_000 + millis) * 1_000;
}

/** `MM:SS.mmm` / `HH:MM:SS.mmm` → microseconds, or null. */
export function parseVttTimestamp(text: string): number | null {
  const match = VTT_TIME.exec(text.trim());
  if (match === null) return null;
  const hours = match[1] === undefined ? 0 : Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4]);
  if (minutes >= 60 || seconds >= 60) return null;
  return ((hours * 3600 + minutes * 60 + seconds) * 1_000 + millis) * 1_000;
}

function formatTimestamp(totalUs: number, separator: "," | "."): string {
  const totalMs = Math.floor(totalUs / 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const pad2 = (n: number): string => String(n).padStart(2, "0");
  const pad3 = (n: number): string => String(n).padStart(3, "0");
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}${separator}${pad3(ms)}`;
}

/** Microseconds → `HH:MM:SS,mmm` (SRT form). */
export function formatSrtTimestamp(totalUs: number): string {
  return formatTimestamp(totalUs, ",");
}

/** Microseconds → `HH:MM:SS.mmm` (VTT form). */
export function formatVttTimestamp(totalUs: number): string {
  return formatTimestamp(totalUs, ".");
}

function makeSegment(startUs: number, endUs: number, text: string): CaptionSegment | null {
  const clean = text.replace(/\r/g, "").trim();
  if (clean === "" || !Number.isFinite(startUs) || !Number.isFinite(endUs)) return null;
  if (endUs <= startUs) return null;
  return { startUs, endUs, text: clean };
}

/** Split subtitle text into blocks separated by blank lines. */
function splitBlocks(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block !== "");
}

const TIMING_ARROW = "-->";

/**
 * Parse SRT text. A block is `[index]`, `start --> end`, then the
 * cue text (one or more lines). Blocks without a timing line are
 * counted as skipped, not fatal.
 */
export function parseSrt(text: string): ParsedSubtitles {
  const segments: CaptionSegment[] = [];
  let skipped = 0;
  for (const block of splitBlocks(text)) {
    const lines = block.split("\n").map((line) => line.trim());
    const timingIndex = lines.findIndex((line) => line.includes(TIMING_ARROW));
    if (timingIndex === -1) {
      skipped += 1;
      continue;
    }
    const timing = lines[timingIndex] ?? "";
    const [startText, endText] = timing.split(TIMING_ARROW).map((part) => part.trim());
    const startUs = startText === undefined ? null : parseSrtTimestamp(startText);
    // SRT has no cue settings; anything after the end time that is
    // not a timestamp (e.g. coordinates) is ignored by taking the
    // first token.
    const endToken = endText === undefined ? "" : endText.split(/\s+/)[0] ?? "";
    const endUs = parseSrtTimestamp(endToken);
    const cueText = lines.slice(timingIndex + 1).join("\n");
    const segment = startUs === null || endUs === null ? null : makeSegment(startUs, endUs, cueText);
    if (segment === null) skipped += 1;
    else segments.push(segment);
  }
  segments.sort((a, b) => a.startUs - b.startUs);
  return { segments, skipped };
}

/**
 * Parse WebVTT text. The `WEBVTT` header, `NOTE` comments and cue
 * identifiers are skipped; cue settings after the end timestamp are
 * ignored. Timestamps may be `MM:SS.mmm` or `HH:MM:SS.mmm`.
 */
export function parseVtt(text: string): ParsedSubtitles {
  const segments: CaptionSegment[] = [];
  let skipped = 0;
  const blocks = splitBlocks(text);
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim());
    const first = lines[0] ?? "";
    if (first.startsWith("WEBVTT")) continue;
    if (first.startsWith("NOTE")) continue;
    const timingIndex = lines.findIndex((line) => line.includes(TIMING_ARROW));
    if (timingIndex === -1) {
      skipped += 1;
      continue;
    }
    const timing = lines[timingIndex] ?? "";
    const [startText, rest] = timing.split(TIMING_ARROW).map((part) => part.trim());
    const startUs = startText === undefined ? null : parseVttTimestamp(startText);
    // The end timestamp is the first token; the rest is cue settings.
    const endToken = rest === undefined ? "" : rest.split(/\s+/)[0] ?? "";
    const endUs = parseVttTimestamp(endToken);
    const cueText = lines.slice(timingIndex + 1).join("\n");
    const segment = startUs === null || endUs === null ? null : makeSegment(startUs, endUs, cueText);
    if (segment === null) skipped += 1;
    else segments.push(segment);
  }
  segments.sort((a, b) => a.startUs - b.startUs);
  return { segments, skipped };
}

/** Serialise segments as SRT (1-based index, `,` milliseconds). */
export function serializeSrt(segments: CaptionSegment[]): string {
  const sorted = [...segments].sort((a, b) => a.startUs - b.startUs);
  return sorted
    .map(
      (segment, index) =>
        `${index + 1}\n${formatSrtTimestamp(segment.startUs)} --> ${formatSrtTimestamp(segment.endUs)}\n${segment.text}`,
    )
    .join("\n\n") + (sorted.length > 0 ? "\n" : "");
}

/** Serialise segments as WebVTT (`WEBVTT` header, `.` milliseconds). */
export function serializeVtt(segments: CaptionSegment[]): string {
  const sorted = [...segments].sort((a, b) => a.startUs - b.startUs);
  const cues = sorted
    .map(
      (segment) =>
        `${formatVttTimestamp(segment.startUs)} --> ${formatVttTimestamp(segment.endUs)}\n${segment.text}`,
    )
    .join("\n\n");
  return `WEBVTT\n\n${cues}${sorted.length > 0 ? "\n" : ""}`;
}

/** Detect a subtitle format from the file name / first line. */
export function detectSubtitleFormat(
  fileName: string,
  text: string,
): "srt" | "vtt" | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".srt")) return "srt";
  if (lower.endsWith(".vtt")) return "vtt";
  if (text.trimStart().startsWith("WEBVTT")) return "vtt";
  return null;
}

/** Parse subtitle text in the format the file name suggests. */
export function parseSubtitles(fileName: string, text: string): ParsedSubtitles | null {
  const format = detectSubtitleFormat(fileName, text);
  if (format === "srt") return parseSrt(text);
  if (format === "vtt") return parseVtt(text);
  return null;
}
