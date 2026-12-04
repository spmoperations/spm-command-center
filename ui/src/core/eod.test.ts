// The rules of an end-of-day report: real links, the links in a proof box, and which day can be sent.
import { describe, expect, it } from "vitest";
import { dayIsNear, isLink, linksIn, toCheck } from "./eod";

describe("end-of-day report rules", () => {
  it("takes only real links", () => {
    expect(isLink("https://docs.google.com/document/d/abc/edit")).toBe(true);
    expect(isLink("http://loom.com/share/x")).toBe(true);
    expect(isLink("docs.google.com/document")).toBe(false);
    expect(isLink("javascript:alert(1)")).toBe(false);
    expect(isLink("https://localhost/x")).toBe(false);
    expect(isLink("")).toBe(false);
  });

  it("reads the links in a proof box, one per line or by spaces, each once", () => {
    expect(linksIn(" https://a.com/1\nhttps://b.com/2  https://a.com/1 \n\n")).toEqual(["https://a.com/1", "https://b.com/2"]);
    expect(linksIn("")).toEqual([]);
  });

  it("is for the person's own day: a day either side of the server's, no further", () => {
    const now = new Date("2026-12-04T22:00:00Z");
    expect(dayIsNear("2026-12-04", now)).toBe(true);
    // Already the 5th in Asia, still the 4th in America.
    expect(dayIsNear("2026-12-05", now)).toBe(true);
    expect(dayIsNear("2026-12-03", now)).toBe(true);
    expect(dayIsNear("2026-12-01", now)).toBe(false);
    expect(dayIsNear("4 Dec", now)).toBe(false);
  });

  it("counts a finished task nobody has looked at as one to check", () => {
    expect(toCheck({ status: "done", outcome: null })).toBe(true);
    expect(toCheck({ status: "done", outcome: "checked" })).toBe(false);
    expect(toCheck({ status: "in_progress", outcome: null })).toBe(false);
  });
});
