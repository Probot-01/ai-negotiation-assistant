import { describe, expect, it } from "vitest";
import { buildConsentAnnouncement, isConsentMethod } from "@/lib/privacy/consent";

describe("buildConsentAnnouncement", () => {
  it("names the user and company when known", () => {
    const text = buildConsentAnnouncement({ userName: "Saad", userCompany: "Acme" });
    expect(text).toContain("Saad from Acme is using an AI assistant");
  });

  it("falls back to first person without a name", () => {
    expect(buildConsentAnnouncement()).toContain("I am using an AI assistant");
    expect(buildConsentAnnouncement({ userName: "  ", userCompany: "Acme" })).toContain("I am using");
  });

  it("says audio is not stored and asks for agreement", () => {
    const text = buildConsentAnnouncement({ userName: "Saad" });
    expect(text).toMatch(/not recorded or stored/);
    expect(text).toMatch(/Is everyone OK with that\?/);
  });
});

describe("isConsentMethod", () => {
  it("accepts only the known methods", () => {
    expect(isConsentMethod("spoken")).toBe(true);
    expect(isConsentMethod("chat")).toBe(true);
    expect(isConsentMethod("both")).toBe(true);
    expect(isConsentMethod("email")).toBe(false);
    expect(isConsentMethod(undefined)).toBe(false);
  });
});
