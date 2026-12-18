function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/**
 * Matches root-level README filenames regardless of casing (e.g. README.md, readme.md, ReadMe.md).
 */
export function isReadmePath(filePath: string): boolean {
  const trimmed = filePath.trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes("\\")) {
    return false;
  }
  return /^readme(?:\.(?:md|markdown|txt|rst))?$/i.test(trimmed);
}

export function getReadmeChanges(commits: unknown): {
  changed: boolean;
  removed: boolean;
} {
  if (!Array.isArray(commits)) {
    return { changed: false, removed: false };
  }

  let changed = false;
  let removed = false;
  for (const commit of commits) {
    if (!isRecord(commit)) {
      continue;
    }
    const addedOrModified = [
      ...stringArray(commit.added),
      ...stringArray(commit.modified),
    ];
    if (addedOrModified.some(isReadmePath)) {
      changed = true;
      removed = false;
    }
    if (stringArray(commit.removed).some(isReadmePath)) {
      changed = true;
      removed = true;
    }
  }
  return { changed, removed };
}

export function getReadmeFilePath(commits: unknown): string | null {
  if (!Array.isArray(commits)) {
    return null;
  }

  let latestPath: string | null = null;
  for (const commit of commits) {
    if (!isRecord(commit)) {
      continue;
    }
    for (const filePath of [
      ...stringArray(commit.added),
      ...stringArray(commit.modified),
    ]) {
      if (isReadmePath(filePath)) {
        latestPath = filePath.trim();
      }
    }
    if (stringArray(commit.removed).some(isReadmePath)) {
      latestPath = null;
    }
  }
  return latestPath;
}
