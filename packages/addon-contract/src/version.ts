// Add-on contract version and compatibility check.
//
// The versioning rule IS caret semver semantics, which alone encodes the "0.x may break at every minor"
// rule (§3 of the contract): `^0.1.x` does NOT accept a `0.2.x` host. We move to 1.0.0 only after the
// first add-on has validated the contract (the MV2→MV3 lesson).

/** Current contract version exposed by the host. */
export const CONTRACT_VERSION = '0.10.0';

interface Semver {
	readonly major: number;
	readonly minor: number;
	readonly patch: number;
}

function parseSemver(v: string): Semver {
	const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
	if (m === null) throw new Error(`invalid semver version: "${v}"`);
	return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

/**
 * True if a host at version `host` satisfies the contract `range` declared by an add-on.
 * v0.1: supports ONLY the caret range "^x.y.z" (the manifest's form). Other syntaxes → error,
 * so we don't fake a compatibility we cannot yet compute.
 */
export function satisfiesContract(range: string, host: string = CONTRACT_VERSION): boolean {
	if (!range.startsWith('^')) {
		throw new Error(`unsupported contract range in v0.1: "${range}" (expected "^x.y.z")`);
	}
	const req = parseSemver(range.slice(1));
	const h = parseSemver(host);
	if (h.major !== req.major) return false;
	if (req.major === 0) {
		// ^0.y.z → >=0.y.z <0.(y+1).0 : the minor must match (0.x breaks at every minor).
		if (h.minor !== req.minor) return false;
		return h.patch >= req.patch;
	}
	// ^x.y.z with x >= 1 → >=x.y.z <(x+1).0.0
	if (h.minor !== req.minor) return h.minor > req.minor;
	return h.patch >= req.patch;
}
