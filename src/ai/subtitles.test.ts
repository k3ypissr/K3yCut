import { describe, expect, it } from "vitest";
import {
  detectSubtitleFormat,
  formatSrtTimestamp,
  formatVttTimestamp,
  parseSrt,
  parseSrtTimestamp,
  parseSubtitles,
  parseVtt,
  parseVttTimestamp,
  serializeSrt,
  serializeVtt,
} from "./subtitles";
import type { CaptionSegment } from "./subtitles";

describe("parseSrtTimestamp / formatSrtTimestamp", () => {
  it("round-trips a timestamp", () => {
    expect(parseSrtTimestamp("01:02:03,456")).toBe(3_723_456_000);
    expect(formatSrtTimestamp(3_723_456_000)).toBe("01:02:03,456");
  });
  it("rejects out-of-range minutes and seconds", () => {
    expect(parseSrtTimestamp("00:60:00,000")).toBeNull();
    expect(parseSrtTimestamp("00:00:60,000")).toBeNull();
    expect(parseSrtTimestamp("not a time")).toBeNull();
  });
  it("accepts a dot separator", () => {
    expect(parseSrtTimestamp("00:00:01.500")).toBe(1_500_000);
  });
});

describe("parseVttTimestamp / formatVttTimestamp", () => {
  it("accepts MM:SS.mmm and HH:MM:SS.mmm", () => {
    expect(parseVttTimestamp("02:03.456")).toBe(123_456_000);
    expect(parseVttTimestamp("01:02:03.456")).toBe(3_723_456_000);
    expect(formatVttTimestamp(123_456_000)).toBe("00:02:03.456");
  });
  it("rejects the SRT comma separator", () => {
    expect(parseVttTimestamp("00:00:01,500")).toBeNull();
  });
});

const SRT_SAMPLE = [
  "1",
  "00:00:01,000 --> 00:00:04,000",
  "Hello world",
  "",
  "2",
  "00:00:05,500 --> 00:00:08,000",
  "Second line",
  "still second",
  "",
  "3",
  "00:00:09,000 --> 00:00:10,000",
  "Third",
  "",
].join("\n");

const VTT_SAMPLE = [
  "WEBVTT - K3yCut export",
  "",
  "NOTE This is a comment",
  "",
  "cue-one",
  "00:01.000 --> 00:04.000 align:start",
  "Hello world",
  "",
  "00:05.500 --> 00:08.000",
  "Second line",
  "still second",
  "",
].join("\n");

describe("parseSrt", () => {
  it("parses index, timing and multi-line text", () => {
    const { segments, skipped } = parseSrt(SRT_SAMPLE);
    expect(skipped).toBe(0);
    expect(segments).toHaveLength(3);
    expect(segments[0]).toEqual({ startUs: 1_000_000, endUs: 4_000_000, text: "Hello world" });
    expect(segments[1]?.text).toBe("Second line\nstill second");
  });
  it("parses without index lines and with CRLF", () => {
    const { segments } = parseSrt("00:00:01,000 --> 00:00:02,000\r\nNo index\r\n");
    expect(segments).toEqual([{ startUs: 1_000_000, endUs: 2_000_000, text: "No index" }]);
  });
  it("counts unparsable blocks as skipped", () => {
    const { segments, skipped } = parseSrt(`${SRT_SAMPLE}\n\njust some text\n`);
    expect(segments).toHaveLength(3);
    expect(skipped).toBe(1);
  });
  it("drops empty cues and inverted ranges", () => {
    const { segments, skipped } = parseSrt(
      "1\n00:00:02,000 --> 00:00:01,000\nBackwards\n\n2\n00:00:03,000 --> 00:00:04,000\n\n",
    );
    expect(segments).toHaveLength(0);
    expect(skipped).toBe(2);
  });
  it("sorts out-of-order cues by start", () => {
    const { segments } = parseSrt(
      "2\n00:00:05,000 --> 00:00:06,000\nSecond\n\n1\n00:00:01,000 --> 00:00:02,000\nFirst\n",
    );
    expect(segments.map((s) => s.text)).toEqual(["First", "Second"]);
  });
});

describe("parseVtt", () => {
  it("skips the header, notes and cue ids, and ignores settings", () => {
    const { segments, skipped } = parseVtt(VTT_SAMPLE);
    expect(skipped).toBe(0);
    expect(segments).toHaveLength(2);
    expect(segments[0]).toEqual({ startUs: 1_000_000, endUs: 4_000_000, text: "Hello world" });
    expect(segments[1]?.text).toBe("Second line\nstill second");
  });
  it("accepts HH:MM:SS.mmm times", () => {
    const { segments } = parseVtt("WEBVTT\n\n01:02:03.456 --> 01:02:05.000\nTimed\n");
    expect(segments[0]?.startUs).toBe(3_723_456_000);
  });
});

describe("serialise round-trip", () => {
  const segments: CaptionSegment[] = [
    { startUs: 1_000_000, endUs: 4_000_000, text: "Hello world" },
    { startUs: 5_500_000, endUs: 8_000_000, text: "Second line\nstill second" },
    { startUs: 9_000_000, endUs: 10_000_000, text: "Third" },
  ];
  it("SRT parse → serialise → parse is identical", () => {
    const reparsed = parseSrt(serializeSrt(segments));
    expect(reparsed.skipped).toBe(0);
    expect(reparsed.segments).toEqual(segments);
  });
  it("VTT parse → serialise → parse is identical", () => {
    const reparsed = parseVtt(serializeVtt(segments));
    expect(reparsed.skipped).toBe(0);
    expect(reparsed.segments).toEqual(segments);
  });
  it("SRT and VTT carry the same cues across formats", () => {
    const fromSrt = parseVtt(serializeVtt(parseSrt(SRT_SAMPLE).segments));
    expect(fromSrt.segments).toEqual(parseSrt(SRT_SAMPLE).segments);
  });
  it("empty input serialises to an empty string", () => {
    expect(serializeSrt([])).toBe("");
    expect(serializeVtt([])).toBe("WEBVTT\n\n");
  });
});

describe("detectSubtitleFormat / parseSubtitles", () => {
  it("uses the extension, then the WEBVTT header", () => {
    expect(detectSubtitleFormat("caps.srt", SRT_SAMPLE)).toBe("srt");
    expect(detectSubtitleFormat("caps.vtt", VTT_SAMPLE)).toBe("vtt");
    expect(detectSubtitleFormat("caps.txt", VTT_SAMPLE)).toBe("vtt");
    expect(detectSubtitleFormat("caps.txt", SRT_SAMPLE)).toBeNull();
    expect(parseSubtitles("caps.txt", SRT_SAMPLE)).toBeNull();
    expect(parseSubtitles("caps.srt", SRT_SAMPLE)?.segments).toHaveLength(3);
  });
});
