export interface CaptchaSignal {
  detected: boolean;
  marker?: string;
}

const CAPTCHA_MARKERS = [
  'px-captcha',
  'captcha-delivery',
  'human-challenge',
  'Press &amp; Hold',
  'Press & Hold',
  'PerimeterX',
  '_pxCaptcha',
  'px-cdn',
  'Please verify you are a human',
  'Help Us Protect',
];

export function detectCaptcha(html: string): CaptchaSignal {
  for (const m of CAPTCHA_MARKERS) {
    if (html.includes(m)) return { detected: true, marker: m };
  }
  return { detected: false };
}

export function extractTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return null;
  return m[1].replace(/\s+/g, ' ').trim();
}

export function looksLikeListing(title: string | null): boolean {
  if (!title) return false;
  if (/captcha|verify|attention|robot|access denied|are you a human/i.test(title)) return false;
  return /zillow|apartment|rental|for rent|condo|home|house|building/i.test(title);
}
