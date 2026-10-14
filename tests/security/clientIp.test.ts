import { describe, expect, it } from "vitest";
import { clientIp, trustedProxyHops } from "@/lib/security/clientIp";

describe("clientIp", () => {
  const spoofed = new Headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4", "x-real-ip": "9.9.9.9" });

  it("takes the entry the trusted proxy appended, not the client-written ones", () => {
    expect(clientIp(spoofed, undefined, 1)).toBe("1.2.3.4");
    expect(clientIp(spoofed, undefined, 2)).toBe("6.6.6.6");
  });

  it("ignores forwarding headers when no proxy is trusted", () => {
    expect(clientIp(spoofed, undefined, 0)).toBe("local");
  });

  it("falls back when the chain is shorter than the trusted hops", () => {
    expect(clientIp(new Headers({ "x-real-ip": "9.9.9.9" }), undefined, 1)).toBe("9.9.9.9");
    expect(clientIp(new Headers(), undefined, 1)).toBe("local");
  });

  it("prefers the platform-provided IP", () => {
    expect(clientIp(spoofed, "5.5.5.5", 1)).toBe("5.5.5.5");
  });

  it("reads TRUST_PROXY_HOPS, treating junk as 0", () => {
    expect(trustedProxyHops({ TRUST_PROXY_HOPS: "1" })).toBe(1);
    expect(trustedProxyHops({ TRUST_PROXY_HOPS: "abc" })).toBe(0);
    expect(trustedProxyHops({})).toBe(0);
  });
});
