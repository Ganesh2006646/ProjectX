import { describe, expect, it } from "vitest";
import {
  getReadmeChanges,
  getReadmeFilePath,
  isReadmePath,
} from "./github-readme";

describe("README sync detection", () => {
  it("detects README modifications and removals in push commits", () => {
    expect(getReadmeChanges([{ modified: ["README.md"] }])).toEqual({
      changed: true,
      removed: false,
    });
    expect(getReadmeChanges([{ removed: ["README.md"] }])).toEqual({
      changed: true,
      removed: true,
    });
    expect(getReadmeChanges([{ modified: ["src/index.ts"] }])).toEqual({
      changed: false,
      removed: false,
    });
  });

  it("uses the last README change in a push", () => {
    expect(
      getReadmeChanges([{ removed: ["README.md"] }, { added: ["README.md"] }]),
    ).toEqual({ changed: true, removed: false });
  });

  it("supports lowercase and mixed-case root README filenames while ignoring nested paths", () => {
    expect(isReadmePath("README.md")).toBe(true);
    expect(isReadmePath("readme.md")).toBe(true);
    expect(isReadmePath("ReadMe.Md")).toBe(true);
    expect(isReadmePath("README.rst")).toBe(true);
    expect(isReadmePath("README")).toBe(true);
    expect(isReadmePath("docs/README.md")).toBe(false);

    expect(getReadmeChanges([{ modified: ["readme.md"] }])).toEqual({
      changed: true,
      removed: false,
    });
    expect(getReadmeChanges([{ added: ["ReadMe.Md"] }])).toEqual({
      changed: true,
      removed: false,
    });
    expect(getReadmeChanges([{ removed: ["readme.md"] }])).toEqual({
      changed: true,
      removed: true,
    });
    expect(getReadmeChanges([{ modified: ["docs/README.md"] }])).toEqual({
      changed: false,
      removed: false,
    });

    expect(getReadmeFilePath([{ modified: ["ReadMe.Md"] }])).toBe("ReadMe.Md");
    expect(
      getReadmeFilePath([
        { modified: ["readme.md"] },
        { removed: ["readme.md"] },
      ]),
    ).toBeNull();
  });
});
