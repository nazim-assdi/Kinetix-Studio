export interface MediaLicenseMetadata {
  licenseName?: string | null;
  licenseUrl?: string | null;
  creator?: string | null;
}

export interface ReusableMediaLicense {
  allowed: boolean;
  publicDomain: boolean;
  attributionRequired: boolean;
  license: string;
  licenseUrl: string;
  creator: string;
  attribution: string;
  reason?: string;
}

function clean(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Conservative allow-list for downloadable Commons assets.
 * CC BY-NC and CC BY-ND are intentionally excluded from a general reuse
 * library because they do not grant unrestricted commercial use/adaptation.
 */
export function evaluateReusableMediaLicense(metadata: MediaLicenseMetadata): ReusableMediaLicense {
  const license = clean(metadata.licenseName);
  const licenseUrl = clean(metadata.licenseUrl);
  const creator = clean(metadata.creator);
  const normalized = license.toLowerCase();
  const normalizedUrl = licenseUrl.toLowerCase();

  const publicDomain = /public domain|cc0|creative commons zero/i.test(normalized);
  const nonCommercial =
    /\bby[- ]?nc\b|noncommercial/i.test(normalized) ||
    /\/by-nc(?:-|\/)/i.test(normalizedUrl);
  const noDerivatives =
    /\bby[- ]?nd\b|noderivatives/i.test(normalized) ||
    /\/by-nd(?:-|\/)/i.test(normalizedUrl);
  const ccBy =
    /^cc\s*by(?:\s|$)/i.test(license) &&
    /^https:\/\/creativecommons\.org\/licenses\/by\/[0-9.]+\/?$/i.test(licenseUrl);
  const ccBySa =
    /^cc\s*by\s*[- ]?sa(?:\s|$)/i.test(license) &&
    /^https:\/\/creativecommons\.org\/licenses\/by-sa\/[0-9.]+\/?$/i.test(licenseUrl);
  const gfdl = /gfdl|free documentation license/i.test(normalized);
  const attributionRequired = !publicDomain;
  const allowed = publicDomain || ((!nonCommercial && !noDerivatives) && (ccBy || ccBySa || gfdl));

  let reason: string | undefined;
  if (nonCommercial) reason = 'Non-commercial licences are not included in the general-use library.';
  else if (noDerivatives) reason = 'No-derivatives licences are not included because they prohibit adaptation.';
  else if (!allowed) reason = 'The licence is missing, unrecognized or outside the reusable licence allow-list.';
  else if (attributionRequired && !creator) reason = 'The source does not provide a creator name for required attribution.';

  const finallyAllowed = allowed && (publicDomain || Boolean(creator));
  const safeLicenseUrl = licenseUrl || 'https://commons.wikimedia.org/wiki/Commons:Licensing';
  return {
    allowed: finallyAllowed,
    publicDomain,
    attributionRequired,
    license,
    licenseUrl: safeLicenseUrl,
    creator: creator || (publicDomain ? 'Public domain' : 'Unknown creator'),
    attribution: publicDomain
      ? (creator ? 'Public domain · ' + creator : 'Public domain')
      : creator + ' · ' + license,
    ...(reason || (!finallyAllowed && !reason) ? { reason: reason ?? 'A creator is required for attribution.' } : {}),
  };
}
