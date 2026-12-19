import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Windows-safe wrapper around `cf hyperdrive create --body` that passes the JSON payload
 * cleanly from `hyperdrive.json` without shell quote stripping or printing the password.
 */
function main() {
	const configPath = resolve(process.cwd(), "hyperdrive.json");
	const raw = readFileSync(configPath, "utf8");
	const parsed = JSON.parse(raw) as { origin?: { host?: string; password?: string } };

	if (!parsed.origin?.host || parsed.origin.host.includes("PASTE-")) {
		throw new Error("Update origin.host in hyperdrive.json with your Neon production host first.");
	}
	if (!parsed.origin?.password || parsed.origin.password.includes("PASTE-")) {
		throw new Error(
			"Replace PASTE-PASSWORD-HERE in hyperdrive.json with the stockroom_app role password first.",
		);
	}

	const out = execFileSync(
		process.execPath,
		["node_modules/cf/bin/cf", "hyperdrive", "create", "--body", JSON.stringify(parsed)],
		{ encoding: "utf8" },
	);
	console.log(out);
}

main();
