/**
 * Secure IAB VAST XML Parser & Safe URL Validator
 *
 * Implements standard VAST 2.0 / 3.0 / 4.0 linear video creative extraction,
 * safe media URL validation, companion banner extraction, and skip-offset parsing.
 * Works seamlessly in both browser (DOMParser) and Node.js testing environments.
 */

import type { ParsedVastCreative, VastCompanionCreative } from './adTypes';

/**
 * Validates that an external URL uses a safe web scheme (http: or https:).
 * Rejects javascript:, data:, vbscript:, file:, or malformed inputs.
 */
export function isValidSafeUrl(urlString: unknown): boolean {
  if (typeof urlString !== 'string') return false;
  const trimmed = urlString.trim();
  if (!trimmed) return false;

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Strips CDATA wrappers and trims whitespace.
 */
function cleanXmlText(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

/**
 * Parses time format HH:MM:SS or MM:SS or plain seconds into a number.
 */
export function parseDurationToSeconds(durationStr?: string | null): number {
  if (!durationStr || typeof durationStr !== 'string') return 15;
  const cleaned = cleanXmlText(durationStr);
  const parts = cleaned.split(':').map((p) => parseFloat(p));

  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return Math.max(1, parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
    return Math.max(1, parts[0] * 60 + parts[1]);
  }

  const raw = parseFloat(cleaned);
  return Number.isFinite(raw) && raw > 0 ? Math.max(1, raw) : 15;
}

/**
 * Parses skipoffset attribute (e.g. "00:00:05", "5", "10%").
 */
export function parseSkipOffset(skipOffsetStr?: string | null, totalDuration: number = 15): number {
  if (!skipOffsetStr || typeof skipOffsetStr !== 'string') return 5;
  const cleaned = cleanXmlText(skipOffsetStr);

  if (cleaned.endsWith('%')) {
    const percent = parseFloat(cleaned);
    if (Number.isFinite(percent) && percent >= 0) {
      return Math.round((percent / 100) * totalDuration);
    }
  }

  const parsedSeconds = parseDurationToSeconds(cleaned);
  return Math.min(parsedSeconds, totalDuration);
}

/**
 * Safe regex-based fallback extractor for environments where DOMParser is not loaded.
 */
function parseVastWithRegex(xmlText: string): ParsedVastCreative | null {
  // Check for root VAST tag
  if (!/<VAST[^>]*>[\s\S]*<\/VAST>/i.test(xmlText)) {
    return null;
  }

  // Check if it only contains an Error tag without InLine/Creative
  if (/<Error[^>]*>[\s\S]*?<\/Error>/i.test(xmlText) && !/<MediaFile[^>]*>/i.test(xmlText)) {
    return null;
  }

  // Extract MediaFile URLs
  const mediaMatches = [...xmlText.matchAll(/<MediaFile\b([^>]*)>([\s\S]*?)<\/MediaFile>/gi)];
  if (mediaMatches.length === 0) {
    return null;
  }

  // Find preferred video/mp4 media file or first valid HTTP/HTTPS media file
  let selectedMediaUrl: string | null = null;
  for (const match of mediaMatches) {
    const attrs = match[1] || '';
    const rawUrl = cleanXmlText(match[2] || '');
    if (isValidSafeUrl(rawUrl)) {
      if (/type\s*=\s*["']video\/mp4["']/i.test(attrs) || !selectedMediaUrl) {
        selectedMediaUrl = rawUrl;
        if (/type\s*=\s*["']video\/mp4["']/i.test(attrs)) break;
      }
    }
  }

  if (!selectedMediaUrl) {
    return null;
  }

  // Extract Duration
  const durationMatch = xmlText.match(/<Duration[^>]*>([\s\S]*?)<\/Duration>/i);
  const durationSeconds = parseDurationToSeconds(durationMatch?.[1]);

  // Extract skipoffset from <Linear ...>
  const linearMatch = xmlText.match(/<Linear\b([^>]*)>/i);
  const skipAttrMatch = linearMatch?.[1]?.match(/skipoffset\s*=\s*["']([^"']+)["']/i);
  const skipOffsetSeconds = parseSkipOffset(skipAttrMatch?.[1], durationSeconds);

  // Extract ClickThrough
  const clickThroughMatch = xmlText.match(/<ClickThrough[^>]*>([\s\S]*?)<\/ClickThrough>/i);
  const rawClickThrough = clickThroughMatch ? cleanXmlText(clickThroughMatch[1]) : undefined;
  const clickThroughUrl = isValidSafeUrl(rawClickThrough) ? rawClickThrough : undefined;

  // Extract Title & Description
  const titleMatch = xmlText.match(/<AdTitle[^>]*>([\s\S]*?)<\/AdTitle>/i);
  const title = titleMatch ? cleanXmlText(titleMatch[1]) : undefined;

  const descMatch = xmlText.match(/<Description[^>]*>([\s\S]*?)<\/Description>/i);
  const description = descMatch ? cleanXmlText(descMatch[1]) : undefined;

  // Extract Companion Ad
  let companion: VastCompanionCreative | undefined;
  const companionMatch = xmlText.match(/<Companion\b([^>]*)>([\s\S]*?)<\/Companion>/i);
  if (companionMatch) {
    const compAttrs = companionMatch[1] || '';
    const compBody = companionMatch[2] || '';

    const staticResMatch = compBody.match(/<StaticResource[^>]*>([\s\S]*?)<\/StaticResource>/i);
    const rawImgUrl = staticResMatch ? cleanXmlText(staticResMatch[1]) : undefined;

    if (isValidSafeUrl(rawImgUrl)) {
      const compClickMatch = compBody.match(/<CompanionClickThrough[^>]*>([\s\S]*?)<\/CompanionClickThrough>/i);
      const rawCompTarget = compClickMatch ? cleanXmlText(compClickMatch[1]) : undefined;

      const widthMatch = compAttrs.match(/width\s*=\s*["']?(\d+)["']?/i);
      const heightMatch = compAttrs.match(/height\s*=\s*["']?(\d+)["']?/i);

      companion = {
        imageUrl: rawImgUrl!,
        targetUrl: isValidSafeUrl(rawCompTarget) ? rawCompTarget : undefined,
        width: widthMatch ? parseInt(widthMatch[1], 10) : 300,
        height: heightMatch ? parseInt(heightMatch[1], 10) : 250,
        altText: title || 'Sponsored advertisement',
      };
    }
  }

  return {
    mediaUrl: selectedMediaUrl,
    durationSeconds,
    skipOffsetSeconds,
    clickThroughUrl,
    title,
    description,
    ctaText: clickThroughUrl ? 'Learn More' : undefined,
    companion,
  };
}

/**
 * Parses a standard IAB VAST XML document into a safe, normalized video creative.
 * Returns null if the XML is malformed, lacks valid media files, or represents an ad error.
 */
export function parseVastXml(xmlText: unknown): ParsedVastCreative | null {
  if (typeof xmlText !== 'string' || !xmlText.trim()) {
    return null;
  }

  const trimmed = xmlText.trim();

  // Try standard DOMParser if present in the runtime
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(trimmed, 'text/xml');

      // Check for XML parse errors
      if (doc.getElementsByTagName('parsererror').length > 0) {
        return parseVastWithRegex(trimmed);
      }

      // Check for <Error> tags without creative elements
      const errorElements = doc.getElementsByTagName('Error');
      const mediaFiles = doc.getElementsByTagName('MediaFile');
      if (errorElements.length > 0 && mediaFiles.length === 0) {
        return null;
      }

      if (mediaFiles.length === 0) {
        return null;
      }

      // Locate preferred video/mp4 media file
      let selectedMediaUrl: string | null = null;
      for (let i = 0; i < mediaFiles.length; i++) {
        const fileNode = mediaFiles[i];
        const rawUrl = cleanXmlText(fileNode.textContent || '');
        if (isValidSafeUrl(rawUrl)) {
          const type = fileNode.getAttribute('type') || '';
          if (type.toLowerCase().includes('mp4') || !selectedMediaUrl) {
            selectedMediaUrl = rawUrl;
            if (type.toLowerCase().includes('mp4')) break;
          }
        }
      }

      if (!selectedMediaUrl) {
        return null;
      }

      // Duration
      const durationElem = doc.getElementsByTagName('Duration')[0];
      const durationSeconds = parseDurationToSeconds(durationElem?.textContent);

      // Linear skipoffset
      const linearElem = doc.getElementsByTagName('Linear')[0];
      const skipOffsetSeconds = parseSkipOffset(
        linearElem?.getAttribute('skipoffset'),
        durationSeconds
      );

      // ClickThrough
      const clickThroughElem = doc.getElementsByTagName('ClickThrough')[0];
      const rawClickThrough = clickThroughElem ? cleanXmlText(clickThroughElem.textContent || '') : undefined;
      const clickThroughUrl = isValidSafeUrl(rawClickThrough) ? rawClickThrough : undefined;

      // Title & Description
      const titleElem = doc.getElementsByTagName('AdTitle')[0];
      const title = titleElem ? cleanXmlText(titleElem.textContent || '') : undefined;

      const descElem = doc.getElementsByTagName('Description')[0];
      const description = descElem ? cleanXmlText(descElem.textContent || '') : undefined;

      // Companion Ad
      let companion: VastCompanionCreative | undefined;
      const companionElem = doc.getElementsByTagName('Companion')[0];
      if (companionElem) {
        const staticResElem = companionElem.getElementsByTagName('StaticResource')[0];
        const rawImgUrl = staticResElem ? cleanXmlText(staticResElem.textContent || '') : undefined;

        if (isValidSafeUrl(rawImgUrl)) {
          const compClickElem = companionElem.getElementsByTagName('CompanionClickThrough')[0];
          const rawCompTarget = compClickElem ? cleanXmlText(compClickElem.textContent || '') : undefined;

          const width = parseInt(companionElem.getAttribute('width') || '300', 10);
          const height = parseInt(companionElem.getAttribute('height') || '250', 10);

          companion = {
            imageUrl: rawImgUrl!,
            targetUrl: isValidSafeUrl(rawCompTarget) ? rawCompTarget : undefined,
            width: Number.isFinite(width) ? width : 300,
            height: Number.isFinite(height) ? height : 250,
            altText: title || 'Sponsored advertisement',
          };
        }
      }

      return {
        mediaUrl: selectedMediaUrl,
        durationSeconds,
        skipOffsetSeconds,
        clickThroughUrl,
        title,
        description,
        ctaText: clickThroughUrl ? 'Learn More' : undefined,
        companion,
      };
    } catch {
      return parseVastWithRegex(trimmed);
    }
  }

  return parseVastWithRegex(trimmed);
}
