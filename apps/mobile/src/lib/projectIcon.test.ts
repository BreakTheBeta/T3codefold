import type { ProjectIconOverride } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveProjectChipIcon, resolveProjectIconGlyph } from "./projectIcon";

describe("resolveProjectIconGlyph", () => {
  it("draws a curated Lucide override as its glyph", () => {
    expect(
      resolveProjectIconGlyph({ kind: "lucide", name: "rocket", color: "violet" }, "Launchpad"),
    ).toEqual({ kind: "lucide", name: "rocket", color: "violet" });
  });

  it("falls back to the monogram for a Lucide name mobile does not bundle", () => {
    expect(
      resolveProjectIconGlyph({ kind: "lucide", name: "alarm-smoke", color: "blue" }, "Fold app"),
    ).toEqual({ kind: "monogram", text: "FA", color: "blue" });
  });
});

const project = (title: string, projectIcon?: ProjectIconOverride) => ({
  title,
  workspaceRoot: `/work/${title}`,
  projectIcon,
});

describe("resolveProjectChipIcon", () => {
  const favicon = () => "https://env.example/favicon.png";

  it("prefers a custom icon over the favicon", () => {
    expect(
      resolveProjectChipIcon(
        project("t3code", { kind: "monogram", text: "Q7", color: "violet" }),
        null,
        favicon,
      ),
    ).toEqual({ kind: "monogram", text: "Q7", color: "violet" });
    expect(
      resolveProjectChipIcon(project("t3code", { kind: "emoji", emoji: "🚀" }), null, favicon),
    ).toEqual({ kind: "emoji", emoji: "🚀" });
    expect(
      resolveProjectChipIcon(
        project("lucide proj", { kind: "lucide", name: "rocket", color: "emerald" }),
        null,
        favicon,
      ),
    ).toEqual({ kind: "monogram", text: "LP", color: "emerald" });
  });
});
