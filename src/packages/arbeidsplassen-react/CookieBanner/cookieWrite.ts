type SameSiteValue = "Lax" | "Strict" | "None";

type WriteCookieOptions = {
    name: string;
    value: string;
    days?: number; // default 90
    /** Fast utløpstidspunkt. Overstyrer `days` når satt. */
    expiresAt?: Date;
    path?: string; // default "/"
    domain?: string; // default undefined (host-scoped)
    sameSite?: SameSiteValue; // default "Lax"
    secure?: boolean; // default: infer from protocol OR required by SameSite=None
};

const defaultDays = 90 as const;

export const writeBrowserCookie = (opts: WriteCookieOptions): void => {
    if (typeof document === "undefined") return;

    const { name, value, days = defaultDays, expiresAt, path = "/", domain, sameSite = "Lax", secure } = opts;

    // Best effort: https? => secure true; http (localhost) => secure false.
    const isHttps = typeof window !== "undefined" && window.location.protocol === "https:";
    const mustSecure = sameSite === "None";
    const secureFlag = typeof secure === "boolean" ? secure : mustSecure ? true : isHttps;

    // Calculate expiry
    const maxAgeSeconds = expiresAt
        ? Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000))
        : Math.round(days * 86400);
    const expiresUTC = (expiresAt ?? new Date(Date.now() + maxAgeSeconds * 1000)).toUTCString();

    // Build attributes
    const parts: string[] = [];
    parts.push(`${name}=${encodeURIComponent(value)}`);
    parts.push(`Expires=${expiresUTC}`);
    parts.push(`Max-Age=${maxAgeSeconds}`);
    parts.push(`Path=${path}`);
    if (domain) parts.push(`Domain=${domain}`);
    parts.push(`SameSite=${sameSite}`);
    if (secureFlag) parts.push("Secure");

    document.cookie = parts.join("; ");
};
