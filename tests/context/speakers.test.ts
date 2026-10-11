import { describe, expect, it } from "vitest";
import {
  contactsFromSetup,
  namesForCoach,
  rolesForCoach,
  sideOf,
  theirLabel,
  theirVoices,
  voiceKeyOf,
} from "@/lib/context/speakers";

describe("sideOf", () => {
  it("treats speaker 0 as the user by default and everyone else as their side", () => {
    expect(sideOf(0, "me")).toBe("us");
    expect(sideOf(1, "me")).toBe("them");
    expect(sideOf(2, "me")).toBe("them");
  });

  it("makes speaker 1 the user when speaker 0 is them, and keeps a third voice on their side", () => {
    expect(sideOf(0, "them")).toBe("them");
    expect(sideOf(1, "them")).toBe("us");
    expect(sideOf(2, "them")).toBe("them");
  });
});

describe("theirVoices", () => {
  it("lists voices on their side in the order they first spoke", () => {
    const segments = [
      { speakerId: 0, voice: 0 },
      { speakerId: 1, voice: 2 },
      { speakerId: 1, voice: 0 },
      { speakerId: 1, voice: 2 },
    ];
    expect(theirVoices(segments, "me")).toEqual(["2", "0"]);
  });

  it("falls back to the speaker number for transcripts saved before voices were kept", () => {
    expect(voiceKeyOf({ speakerId: 3 })).toBe("3");
    expect(theirVoices([{ speakerId: 0 }, { speakerId: 1 }, { speakerId: 2 }], "me")).toEqual(["1", "2"]);
  });
});

describe("theirLabel", () => {
  it("says Counterparty while only one voice has been heard", () => {
    expect(theirLabel("1", {}, ["1"])).toBe("Counterparty");
  });

  it("numbers unnamed voices once several speak, and uses names and roles when given", () => {
    const names = { "2": { name: "Priya", role: "CFO" }, "5": { name: "Raj", role: "" } };
    expect(theirLabel("2", names, ["0", "2", "5"])).toBe("Priya (CFO)");
    expect(theirLabel("5", names, ["0", "2", "5"])).toBe("Raj");
    expect(theirLabel("0", names, ["0", "2", "5"])).toBe("Speaker 1");
  });
});

describe("namesForCoach", () => {
  it("sends only voices that have a name or role", () => {
    expect(
      namesForCoach({ "1": { name: "Priya", role: "CFO" }, "2": { name: " ", role: "" }, "3": { name: "", role: "Legal" } })
    ).toEqual({ "1": "Priya, CFO", "3": "Legal" });
  });
});

describe("contactsFromSetup", () => {
  it("pairs several contacts with their roles by position", () => {
    expect(contactsFromSetup({ counterpartyContact: "Priya Shah, Raj Mehta", counterpartyRole: "CFO, Head of Procurement" })).toEqual([
      { name: "Priya Shah", role: "CFO" },
      { name: "Raj Mehta", role: "Head of Procurement" },
    ]);
  });

  it("gives a single role to the first of several names only", () => {
    expect(contactsFromSetup({ counterpartyContact: "Priya and Raj", counterpartyRole: "CFO" })).toEqual([
      { name: "Priya", role: "CFO" },
      { name: "Raj", role: "" },
    ]);
  });

  it("returns nothing when the setup names nobody", () => {
    expect(contactsFromSetup({ counterpartyContact: "", counterpartyRole: "" })).toEqual([]);
    expect(contactsFromSetup(null)).toEqual([]);
  });
});

describe("rolesForCoach", () => {
  it("sends only known deal roles on voices that have a name or title", () => {
    expect(
      rolesForCoach({
        "1": { name: "Priya", role: "CFO", dealRole: "decision maker" },
        "2": { name: "", role: "", dealRole: "blocker" },
        "3": { name: "Raj", role: "", dealRole: "" },
        "4": { name: "Ana", role: "", dealRole: "boss" as never },
      })
    ).toEqual({ "1": "decision maker" });
  });
});
