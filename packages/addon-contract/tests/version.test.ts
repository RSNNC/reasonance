import { describe, it, expect } from 'vitest';
import { CONTRACT_VERSION, satisfiesContract } from '../src/index';

describe('satisfiesContract (versioning rule §3)', () => {
	it('the current version satisfies its own caret', () => {
		expect(satisfiesContract(`^${CONTRACT_VERSION}`)).toBe(true);
	});

	it('0.x breaks at every minor: ^0.1.0 does NOT accept host 0.2.0', () => {
		expect(satisfiesContract('^0.1.0', '0.2.0')).toBe(false);
	});

	it('0.x: host patch >= required ok, lower no', () => {
		expect(satisfiesContract('^0.1.0', '0.1.5')).toBe(true);
		expect(satisfiesContract('^0.1.3', '0.1.1')).toBe(false);
	});

	it('different major → false', () => {
		expect(satisfiesContract('^1.2.0', '2.0.0')).toBe(false);
	});

	it('>=1.0: higher host minor ok, lower no', () => {
		expect(satisfiesContract('^1.2.0', '1.5.0')).toBe(true);
		expect(satisfiesContract('^1.2.0', '1.1.0')).toBe(false);
	});

	it('non-caret range → error (no fake compatibility)', () => {
		expect(() => satisfiesContract('>=0.1.0')).toThrow();
	});
});
