import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/security/safeRedirect";

describe("safeNextPath", () => {
  it.each([
    ["/meeting", "/meeting"],
    ["/recap?x=1#top", "/recap?x=1#top"],
    ["/a/../setup", "/setup"],
    // Percent-encoded characters stay encoded in the path, so they are harmless.
    ["/%0a/evil", "/%0a/evil"],
  ])("keeps same-site path %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    "https://evil.com",
    "//evil.com",
    "/\\evil.com",
    "/\\/evil.com",
    "\\\\evil.com",
    "/\t/evil.com",
    "javascript:alert(1)",
    "meeting",
  ])("falls back to / for %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });
});
