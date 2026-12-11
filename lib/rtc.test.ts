import { describe, expect, it } from "vitest";
import { sanitizeIce } from "./rtc";

describe("sanitizeIce (relay servers received with an offer)", () => {
  it("rejects all TURN URLs even when credentials arrive in an offer", () => {
    const out = sanitizeIce([
      { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "https://evil.example", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" },
    ]);
    expect(out).toEqual([]);
  });
  it("rejects non-arrays and entries without valid URLs", () => {
    expect(sanitizeIce("x")).toEqual([]);
    expect(sanitizeIce([{ urls: "http://a" }, null, 5])).toEqual([]);
  });
  it("caps the list at 6 servers", () => {
    expect(sanitizeIce(Array.from({ length: 10 }, () => ({ urls: "stun:a" })))).toHaveLength(6);
  });
});
