import { classifyHost } from "@better-auth/core/utils/host";
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Creates a Worker-compatible CIMD metadata fetcher.
 * - Enforces HTTPS and GET/HEAD methods.
 * - Rejects loopback, private, and special-use IP literals.
 * - Refuses HTTP redirects (301, 302, 303, 307, 308) to prevent SSRF bypasses.
 * - Allows 304 Not Modified so Better Auth's CIMD cache revalidation with If-None-Match works.
 */
export function createWorkerCimdFetcher(fetchImpl: FetchLike = fetch): ClientMetadataResourceFetch {
	return async (input, init) => {
		const request = new Request(input, init);
		const url = new URL(request.url);

		if (url.protocol !== "https:") {
			throw new TypeError("CIMD fetcher requires an HTTPS URL");
		}
		if (request.method !== "GET" && request.method !== "HEAD") {
			throw new TypeError("CIMD fetcher supports only GET and HEAD requests");
		}

		const hostCheck = classifyHost(url.hostname);
		if (hostCheck.literal !== "fqdn" && hostCheck.kind !== "public") {
			throw new TypeError("CIMD metadata hostname must resolve only to public-routable addresses");
		}

		const response = await fetchImpl(request, { redirect: "manual" });

		if (String(response.type) === "opaqueredirect" || REDIRECT_STATUS_CODES.has(response.status)) {
			throw new TypeError(`CIMD fetcher refused redirect response (${response.status})`);
		}

		// 304 Not Modified and normal responses pass straight through for CIMD cache validation.
		return response;
	};
}

export const fetchClientMetadataResource = createWorkerCimdFetcher();
