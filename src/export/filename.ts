/**
 * Export filename (Step 9, web-only).
 *
 * `<project>_<preset>_<YYYYMMDD-HHmmss>.<ext>` — deterministic
 * except for the timestamp, which is injected so tests can pin it.
 */

export function sanitizeFileNamePart(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^a-zA-Z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned === "" ? "k3ycut-export" : cleaned;
}

export function timestampPart(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function exportFileName(
  projectName: string,
  presetId: string,
  extension: string,
  date: Date = new Date(),
): string {
  return `${sanitizeFileNamePart(projectName)}_${sanitizeFileNamePart(presetId)}_${timestampPart(date)}.${extension}`;
}
