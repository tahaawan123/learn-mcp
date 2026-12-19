function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function pageShell(title: string, body: string): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)} — Stockroom MCP</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; padding: 24px; display: grid; place-items: center; min-height: 100vh; background: #0f172a; color: #e2e8f0; }
  .card { width: 100%; max-width: 440px; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 28px; box-shadow: 0 20px 40px rgba(0,0,0,.35); }
  h1 { margin: 0 0 6px; font-size: 1.35rem; }
  p.sub { margin: 0 0 20px; color: #94a3b8; font-size: 0.92rem; line-height: 1.45; }
  label { display: block; font-size: 0.85rem; margin: 12px 0 4px; color: #cbd5e1; }
  input { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; font-size: 0.95rem; }
  .tabs { display: flex; gap: 8px; margin-bottom: 14px; }
  .tab { flex: 1; padding: 8px; border-radius: 8px; border: 1px solid #334155; background: #0f172a; color: #cbd5e1; cursor: pointer; font-weight: 600; }
  .tab.active { background: #2563eb; border-color: #2563eb; color: #fff; }
  button.primary { width: 100%; margin-top: 18px; padding: 11px; border-radius: 8px; border: 0; background: #2563eb; color: #fff; font-weight: 600; font-size: 0.95rem; cursor: pointer; }
  button.secondary { width: 100%; margin-top: 10px; padding: 10px; border-radius: 8px; border: 1px solid #475569; background: transparent; color: #cbd5e1; font-weight: 600; cursor: pointer; }
  .err { margin-top: 12px; padding: 10px; border-radius: 8px; background: rgba(239,68,68,.15); color: #fca5a5; font-size: 0.88rem; display: none; }
  .meta { background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 12px; font-size: 0.88rem; margin-bottom: 16px; }
  code { font-family: ui-monospace, monospace; font-size: 0.85em; color: #93c5fd; }
</style>
</head>
<body>
<main class="card">${body}</main>
</body>
</html>`;

	return new Response(html, {
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
}

export function renderHomePage(baseURL: string): Response {
	return pageShell(
		"Stockroom Sales MCP Server",
		`<h1>Stockroom Production Sales MCP (Step 06)</h1>
		<p class="sub">Protected remote MCP server backed by Better Auth (D1), Cloudflare Hyperdrive, least-privilege Neon Postgres role, and forced Row-Level Security.</p>
		<div class="meta">
			<div><strong>MCP endpoint:</strong> <code>${escapeHtml(baseURL)}/mcp</code></div>
			<div><strong>Resource metadata:</strong> <code>/.well-known/oauth-protected-resource/mcp</code></div>
			<div><strong>Auth server metadata:</strong> <code>/.well-known/oauth-authorization-server</code></div>
		</div>
		<a href="/login"><button class="primary" type="button">Sign in or create account</button></a>`,
	);
}

export function renderLoginPage(): Response {
	return pageShell(
		"Sign in",
		`<h1>Sign in to Stockroom</h1>
		<p class="sub">Connect your Claude or ChatGPT session. First-time sign-up automatically creates your personal company workspace.</p>
		<div class="tabs">
			<button type="button" class="tab active" id="tab-signin">Sign In</button>
			<button type="button" class="tab" id="tab-signup">Create Account</button>
		</div>
		<form id="auth-form">
			<div id="name-wrap" style="display:none">
				<label for="name">Full name</label>
				<input id="name" name="name" type="text" placeholder="Taha Awan" autocomplete="name" />
			</div>
			<label for="email">Email</label>
			<input id="email" name="email" type="email" required placeholder="you@example.com" autocomplete="email" />
			<label for="password">Password</label>
			<input id="password" name="password" type="password" required minlength="8" placeholder="At least 8 characters" autocomplete="current-password" />
			<button class="primary" type="submit" id="submit-btn">Sign In & Continue</button>
			<div class="err" id="err-box"></div>
		</form>
		<script>
		(() => {
			let mode = "signin";
			const tabIn = document.getElementById("tab-signin");
			const tabUp = document.getElementById("tab-signup");
			const nameWrap = document.getElementById("name-wrap");
			const nameInput = document.getElementById("name");
			const submitBtn = document.getElementById("submit-btn");
			const errBox = document.getElementById("err-box");

			function setMode(next) {
				mode = next;
				tabIn.classList.toggle("active", next === "signin");
				tabUp.classList.toggle("active", next === "signup");
				nameWrap.style.display = next === "signup" ? "block" : "none";
				nameInput.required = next === "signup";
				submitBtn.textContent = next === "signup" ? "Create Account & Continue" : "Sign In & Continue";
				errBox.style.display = "none";
			}
			tabIn.addEventListener("click", () => setMode("signin"));
			tabUp.addEventListener("click", () => setMode("signup"));

			document.getElementById("auth-form").addEventListener("submit", async (e) => {
				e.preventDefault();
				errBox.style.display = "none";
				submitBtn.disabled = true;
				try {
					const email = document.getElementById("email").value.trim();
					const password = document.getElementById("password").value;
					const name = nameInput.value.trim();
					const endpoint = mode === "signup" ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email";
					const payload = mode === "signup" ? { email, password, name } : { email, password };
					const res = await fetch(endpoint, {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						credentials: "include",
						body: JSON.stringify(payload),
					});
					const data = await res.json().catch(() => ({}));
					if (!res.ok) {
						throw new Error(data.message || data.error || "Authentication failed");
					}
					const search = window.location.search;
					if (search && search.length > 1) {
						window.location.assign("/api/auth/oauth2/authorize" + search);
					} else {
						window.location.assign("/");
					}
				} catch (err) {
					errBox.textContent = err instanceof Error ? err.message : String(err);
					errBox.style.display = "block";
					submitBtn.disabled = false;
				}
			});
		})();
		</script>`,
	);
}

export function renderConsentPage(info: {
	userEmail: string;
	userName: string;
	orgName: string;
	role: string;
	clientId: string;
	scopes: string[];
}): Response {
	const scopesHtml =
		info.scopes.length > 0
			? info.scopes.map((s) => `<code>${escapeHtml(s)}</code>`).join(" ")
			: "<code>default</code>";

	return pageShell(
		"Authorize Access",
		`<h1>Authorize MCP Connector</h1>
		<p class="sub">An AI client is requesting access to your Stockroom company sales data.</p>
		<div class="meta">
			<div><strong>Signed in as:</strong> ${escapeHtml(info.userName)} (${escapeHtml(info.userEmail)})</div>
			<div><strong>Company:</strong> ${escapeHtml(info.orgName)} (role: <code>${escapeHtml(info.role)}</code>)</div>
			<div><strong>Client ID:</strong> <code>${escapeHtml(info.clientId || "MCP Client")}</code></div>
			<div><strong>Scopes:</strong> ${scopesHtml}</div>
		</div>
		<button class="primary" type="button" id="approve-btn">Allow Access</button>
		<button class="secondary" type="button" id="deny-btn">Deny</button>
		<div class="err" id="err-box"></div>
		<script>
		(() => {
			const errBox = document.getElementById("err-box");
			async function respond(accept) {
				errBox.style.display = "none";
				try {
					const rawQuery = window.location.search.startsWith("?") ? window.location.search.slice(1) : "";
					const res = await fetch("/api/auth/oauth2/consent", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						credentials: "include",
						body: JSON.stringify({
							accept,
							...(rawQuery ? { oauth_query: rawQuery } : {}),
						}),
					});
					const data = await res.json().catch(() => ({}));
					if (!res.ok || !data.url) {
						throw new Error(data.message || data.error || "Could not process consent");
					}
					window.location.assign(data.url);
				} catch (err) {
					errBox.textContent = err instanceof Error ? err.message : String(err);
					errBox.style.display = "block";
				}
			}
			document.getElementById("approve-btn").addEventListener("click", () => respond(true));
			document.getElementById("deny-btn").addEventListener("click", () => respond(false));
		})();
		</script>`,
	);
}
