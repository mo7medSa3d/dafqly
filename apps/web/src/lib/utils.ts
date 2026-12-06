import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

const DEFAULT_TIMEZONE = "Africa/Cairo";
const CAIRO_ISO_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: DEFAULT_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** shadcn/ui class merger: clsx + tailwind-merge. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Deterministic calendar date (YYYY-MM-DD) in `timeZone` (default `Africa/Cairo`), `offsetDays` from today. Avoids SSR(UTC)-vs-client(Cairo) hydration mismatches around midnight. */
export function todayIso(offsetDays = 0, timeZone = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  const fmt =
    timeZone === DEFAULT_TIMEZONE
      ? CAIRO_ISO_FMT
      : new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const parts = fmt.formatToParts(now);
  const y = Number(parts.find((p) => p.type === "year")?.value);
  const m = Number(parts.find((p) => p.type === "month")?.value);
  const d = Number(parts.find((p) => p.type === "day")?.value);
  if (!offsetDays) {
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
}

/** Validate and normalize an internal navigation path under `/${locale}/...`; rejects external URLs, protocol schemes, and protocol-relative paths. */
export function toSafeLocalePath(raw: string | null | undefined, locale: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("//") || trimmed.includes("\\") || /[\u0000-\u001f\u007f]/.test(trimmed)) { // eslint-disable-line no-control-regex -- deliberate control-char rejection at a redirect boundary
    return null;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return null;
  if (trimmed === `/${locale}` || trimmed.startsWith(`/${locale}/`)) return trimmed;
  return `/${locale}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
}

export const SUPPORTED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

/** Resolve supported image MIME from File.type with extension fallback when browser omits type. */
export function resolveImageMime(file: File): string | null {
  const raw = file.type.toLowerCase().trim();
  const normalized = raw === "image/jpg" ? "image/jpeg" : raw;
  if (SUPPORTED_IMAGE_MIMES.has(normalized)) return normalized;
  if (!normalized) {
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "png") return "image/png";
    if (ext === "webp") return "image/webp";
    if (ext === "heic") return "image/heic";
    if (ext === "heif") return "image/heif";
  }
  return null;
}

/** Read a File into a raw base64 payload (stripping the Data URL prefix). */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/** Copy text using Clipboard API with a safe textarea fallback for restricted webviews. */
export async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fallback below */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
