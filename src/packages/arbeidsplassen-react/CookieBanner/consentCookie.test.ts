import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    CONSENT_COOKIE_NAME,
    type ConsentCookie,
    isValidConsentTimestamp,
    makeSetCookieHeader,
    readConsent,
    readConsentFromCookieHeader,
    upsertConsent,
} from "./consentCookie";
import { getCookie } from "./cookieBannerUtils";

const NOW = new Date("2026-12-08T10:00:00.000Z");
const DAY_MS = 86_400_000;
const daysAgo = (d: number): string => new Date(NOW.getTime() - d * DAY_MS).toISOString();

const v2 = (updatedAt: string): ConsentCookie => ({
    version: 2,
    timestamp: { createdAt: updatedAt, updatedAt },
    consent: { analytics: true, skyraSurveys: false },
    state: { userActionTaken: true },
});

const v1 = (updatedAt: string) => ({
    version: 1,
    timestamp: { createdAt: updatedAt, updatedAt },
    consent: { analytics: true },
    state: { userActionTaken: true },
});

const legacy = (updatedAt: string) => ({
    consent: { analytics: true },
    userActionTaken: true,
    meta: { createdAt: updatedAt, updatedAt, version: 1 },
});

const cookieDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;
let writes: string[] = [];

const setRawCookie = (value: unknown): void => {
    cookieDescriptor.set!.call(document, `${CONSENT_COOKIE_NAME}=${encodeURIComponent(JSON.stringify(value))}; Path=/`);
};

const maxAgeOf = (setCookie: string): number => Number(/Max-Age=(-?\d+)/.exec(setCookie)?.[1]);
const expiresOf = (setCookie: string): number => Date.parse(/Expires=([^;]+)/.exec(setCookie)![1]);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    writes = [];
    Object.defineProperty(document, "cookie", {
        configurable: true,
        get: () => cookieDescriptor.get!.call(document),
        set: (v: string) => {
            writes.push(v);
            cookieDescriptor.set!.call(document, v);
        },
    });
});

afterEach(() => {
    cookieDescriptor.set!.call(document, `${CONSENT_COOKIE_NAME}=; Max-Age=0; Path=/`);
    delete (document as unknown as Record<string, unknown>).cookie;
    vi.useRealTimers();
});

describe("readConsent", () => {
    it("forlenger ikke levetiden når et gyldig V2-samtykke leses", () => {
        setRawCookie(v2(daysAgo(10)));

        expect(readConsent()?.consent.analytics).toBe(true);
        expect(readConsent()).not.toBeNull();
        expect(writes).toHaveLength(0);
    });

    it.each([
        ["V1", v1],
        ["legacy", legacy],
    ])("migrerer %s og beholder utløp regnet fra updatedAt", (_, make) => {
        setRawCookie(make(daysAgo(10)));

        const result = readConsent();

        expect(result?.version).toBe(2);
        expect(writes).toHaveLength(1);
        expect(maxAgeOf(writes[0])).toBe(80 * 86400);
        expect(expiresOf(writes[0])).toBe(Date.parse(daysAgo(10)) + 90 * DAY_MS);
    });

    it("returnerer null og sletter cookien når samtykket er eldre enn 90 dager", () => {
        setRawCookie(v2(daysAgo(91)));

        expect(readConsent()).toBeNull();
        expect(writes).toHaveLength(1);
        expect(maxAgeOf(writes[0])).toBe(0);
        expect(document.cookie).not.toContain(`${CONSENT_COOKIE_NAME}=`);
    });

    it("avviser updatedAt i fremtiden", () => {
        setRawCookie(v2("9999-12-31T00:00:00.000Z"));

        expect(readConsent()).toBeNull();
    });
});

describe("upsertConsent", () => {
    it("setter updatedAt til nå og utløp til nå + 90 dager", () => {
        setRawCookie(v2(daysAgo(60)));

        const result = upsertConsent((prev) => ({ ...prev!, consent: { analytics: false, skyraSurveys: false } }));

        expect(result.timestamp.updatedAt).toBe(NOW.toISOString());
        expect(result.timestamp.createdAt).toBe(daysAgo(60));
        expect(maxAgeOf(writes[writes.length - 1])).toBe(90 * 86400);
    });
});

describe("isValidConsentTimestamp", () => {
    it.each([
        ["godtar streng ISO i fortiden", daysAgo(1), true],
        ["godtar tid innenfor tillatt klokkeskjevhet", new Date(NOW.getTime() + 60_000).toISOString(), true],
        ["avviser tid for langt fram", new Date(NOW.getTime() + 10 * 60_000).toISOString(), false],
        ["avviser løst datoformat", "December 8, 2026", false],
        ["avviser ISO uten millisekunder", "2026-12-01T10:00:00Z", false],
    ])("%s", (_, value, expected) => {
        expect(isValidConsentTimestamp(value)).toBe(expected);
    });
});

describe("server-header", () => {
    const header = (value: unknown) => `foo=bar; ${CONSENT_COOKIE_NAME}=${encodeURIComponent(JSON.stringify(value))}`;

    it("kaster ikke på misdannet prosent-koding", () => {
        expect(readConsentFromCookieHeader(`${CONSENT_COOKIE_NAME}=%E0`)).toBeNull();
        expect(getCookie(`${CONSENT_COOKIE_NAME}=%E0`)).toBeNull();
    });

    it("ignorerer utløpt samtykke, også i legacy-format", () => {
        expect(readConsentFromCookieHeader(header(v2(daysAgo(91))))).toBeNull();
        expect(getCookie(header(legacy(daysAgo(91))))).toBeNull();
    });

    it("leser gyldig legacy-samtykke", () => {
        expect(getCookie(header(legacy(daysAgo(5))))?.consent.analytics).toBe(true);
    });

    it("makeSetCookieHeader regner utløp fra updatedAt", () => {
        const setCookie = makeSetCookieHeader(v2(daysAgo(30)));

        expect(maxAgeOf(setCookie)).toBe(60 * 86400);
        expect(expiresOf(setCookie)).toBe(Date.parse(daysAgo(30)) + 90 * DAY_MS);
    });
});
