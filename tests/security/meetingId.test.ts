import path from "path";
import { describe, expect, it } from "vitest";
import { isValidMeetingId, meetingDataPath } from "@/lib/security/meetingId";

const DATA_DIR = path.resolve(process.cwd(), "data");

describe("isValidMeetingId", () => {
  it("accepts UUIDs and simple ids", () => {
    expect(isValidMeetingId("3f2b8c1e-9a4d-4e2f-8b1a-0c9d8e7f6a5b")).toBe(true);
    expect(isValidMeetingId("meeting_42")).toBe(true);
    expect(isValidMeetingId("A".repeat(64))).toBe(true);
  });

  it.each([
    ["empty string", ""],
    ["parent directory", ".."],
    ["traversal", "../../package"],
    ["forward slash", "a/b"],
    ["backslash", "a\\b"],
    ["dot", "a.json"],
    ["space", "a b"],
    ["null byte", "a\0b"],
    ["too long", "A".repeat(65)],
    ["unicode", "réunion"],
  ])("rejects %s", (_label, value) => {
    expect(isValidMeetingId(value)).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(isValidMeetingId(undefined)).toBe(false);
    expect(isValidMeetingId(null)).toBe(false);
    expect(isValidMeetingId(42)).toBe(false);
    expect(isValidMeetingId({ toString: () => "abc" })).toBe(false);
  });
});

describe("meetingDataPath", () => {
  it("builds data/<subdir>/<id>.json", () => {
    expect(meetingDataPath("outcomes", "abc-123")).toBe(path.join(DATA_DIR, "outcomes", "abc-123.json"));
  });

  it("throws on an invalid meetingId before touching the path", () => {
    expect(() => meetingDataPath("outcomes", "../../package")).toThrow("Invalid meetingId");
    expect(() => meetingDataPath("graphs", "")).toThrow("Invalid meetingId");
  });

  it("throws when the subdir would escape data/", () => {
    expect(() => meetingDataPath("../..", "package")).toThrow("escapes the data directory");
    expect(() => meetingDataPath("/etc", "passwd")).toThrow("escapes the data directory");
  });

  it("always stays inside data/", () => {
    for (const subdir of ["graphs", "outcomes", "consent", "a/b"]) {
      expect(meetingDataPath(subdir, "x").startsWith(DATA_DIR + path.sep)).toBe(true);
    }
  });
});
