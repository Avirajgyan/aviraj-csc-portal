import { describe, expect, it } from "vitest";
import { isValidMobile, normalizeMobile, parseMobileSpeech, parseSpokenDigits, spokenToName } from "./speech";
import { phrase, spellDigits } from "./voice";
import { formatTokenCode } from "./csc";

describe("spoken numbers", () => {
  it("converts Hindi number words (Roman) to digits", () => {
    expect(parseSpokenDigits("saat aath nau shunya")).toBe("7890");
  });
  it("converts English number words to digits", () => {
    expect(parseSpokenDigits("seven eight nine zero")).toBe("7890");
  });
  it("converts Hindi number words (Devanagari) to digits", () => {
    expect(parseSpokenDigits("सात आठ नौ शून्य")).toBe("7890");
  });
  it("converts Devanagari digits ७८९ to 789", () => {
    expect(parseSpokenDigits("७८९")).toBe("789");
  });
  it("handles double / triple", () => {
    expect(parseSpokenDigits("double five triple 9")).toBe("55999");
  });
});

describe("mobile number", () => {
  it("strips formatting but never discards extra digits", () => {
    expect(normalizeMobile("98765-43210")).toBe("9876543210");
    expect(normalizeMobile("98765 43210 55")).toBe("987654321055");
    expect(isValidMobile(normalizeMobile("98765 43210 55"))).toBe(false);
  });
  it("drops +91 country code", () => {
    expect(normalizeMobile("+91 88751 31557")).toBe("8875131557");
  });
  it("accepts 91 prefix and rejects incomplete or uncertain typed numbers", () => {
    expect(normalizeMobile("91 98765 43210")).toBe("9876543210");
    expect(isValidMobile(normalizeMobile("987654321"))).toBe(false);
    expect(isValidMobile(normalizeMobile("98765x43210"))).toBe(false);
    expect(isValidMobile(normalizeMobile("+91 987654321055"))).toBe(false);
  });
});

describe("Hinglish names", () => {
  it("writes a Devanagari name in Roman letters", () => {
    expect(spokenToName("रमेश कुमार")).toBe("Ramesh Kumar");
  });
  it("title-cases English names", () => {
    expect(spokenToName("ramesh kumar")).toBe("Ramesh Kumar");
  });
});

describe("token number", () => {
  it("starts at AGS-001 and keeps counting past 999", () => {
    expect(formatTokenCode(1)).toBe("AGS-001");
    expect(formatTokenCode(2)).toBe("AGS-002");
    expect(formatTokenCode(1000)).toBe("AGS-1000");
  });
});

describe("voice mobile entry (strict)", () => {
  it("reads the Hindi example digit by digit", () => {
    expect(parseMobileSpeech("नौ आठ सात छह पांच एक तीन पांच पांच सात").mobile).toBe("9876513557");
  });
  it("accepts plain digits", () => {
    expect(parseMobileSpeech("9876543210").mobile).toBe("9876543210");
  });
  it("accepts English number words", () => {
    expect(parseMobileSpeech("nine eight seven six five four three two one zero").mobile).toBe("9876543210");
  });
  it("normalizes +91, spaces and hyphens", () => {
    expect(parseMobileSpeech("+91 98765-43210").mobile).toBe("9876543210");
  });
  it("handles numbers spoken in groups", () => {
    expect(parseMobileSpeech("ninety eight seventy six five four three two one zero").mobile).toBe("9876543210");
  });
  it("rejects an incomplete number instead of saving it", () => {
    const r = parseMobileSpeech("नौ आठ सात छह पांच");
    expect(r.ok).toBe(false);
    expect(r.mobile).toBe("");
  });
  it("rejects extra digits instead of cutting them off", () => {
    expect(parseMobileSpeech("98765 43210 55").ok).toBe(false);
  });
  it("rejects numbers that cannot be Indian mobiles", () => {
    expect(parseMobileSpeech("1234567890").ok).toBe(false);
  });
  it("flags words it did not understand", () => {
    expect(parseMobileSpeech("98765 hmm 43210").unknown).toEqual(["hmm"]);
  });
  it("validates Indian mobile format", () => {
    expect(isValidMobile("9876543210")).toBe(true);
    expect(isValidMobile("5876543210")).toBe(false);
    expect(isValidMobile("987654321")).toBe(false);
  });
});

describe("more Hinglish names", () => {
  it("keeps the ending of conjunct names and spells Singh", () => {
    expect(spokenToName("नरेंद्र सिंह")).toBe("Narendra Singh");
  });
});

describe("voice readout", () => {
  it("reads mobile numbers digit by digit", () => {
    expect(spellDigits("9876543210")).toBe("9, 8, 7, 6, 5, 4, 3, 2, 1, 0");
  });
  it("reads the token without saying minus", () => {
    expect(phrase.token("hi-IN", "AGS-001")).toBe("टोकन नंबर A G S, 0, 0, 1 तैयार है। कृपया प्रतीक्षा करें।");
  });
});
