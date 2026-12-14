export function isSafeHttpsUrl(raw?: string): boolean {
  return sanitizeExternalUrl(raw) !== undefined;
}

export function sanitizeExternalUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return undefined;
    }
    if (!parsed.hostname) {
      return undefined;
    }
    // Reject embedded credentials in external URLs
    if (parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}
