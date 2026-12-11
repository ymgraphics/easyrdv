import { describe, expect, it } from "vitest";
import { brandingOf, brandStyle, contrast, imageType, lowContrast, textOn } from "@/lib/branding";

describe("branding", () => {
  it("measures contrast like WCAG", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2); // the lightest grey that passes AA
    expect(contrast("#ffffff", "#ffffff")).toBe(1);
  });

  it("picks the readable text colour and warns only when neither passes", () => {
    expect(textOn("#0b5fff")).toBe("#ffffff");
    expect(textOn("#ffd400")).toBe("#111111");
    expect(lowContrast("#0b5fff")).toBe(false);
    expect(lowContrast("#ffd400")).toBe(false);
    expect(lowContrast("#ff5a5a")).toBe(false); // 3.1 with white, but 6.2 with dark text
    expect(lowContrast("#2e8b57")).toBe(true); // mid green: 4.3 with white, 4.5 with dark text, both just under
  });

  it("drops a broken brand instead of failing the page", () => {
    expect(brandingOf({ color: "red" })).toEqual({});
    expect(brandingOf(null)).toEqual({});
    expect(brandingOf({ color: "#123abc", hideCredit: true })).toEqual({ color: "#123abc", hideCredit: true });
  });

  it("sets CSS variables only when there is a colour", () => {
    expect(brandStyle({})).toEqual({});
    expect(brandStyle({ color: "#0b5fff" })).toEqual({ "--brand": "#0b5fff", "--brand-text": "#ffffff" });
  });

  it("recognises image files by their first bytes, not their name", () => {
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe("image/png");
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(imageType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeUndefined();
  });
});
