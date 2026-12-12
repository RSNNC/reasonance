import { describe, it, expect } from 'vitest';
import {
	MockHost,
	CapabilityError,
	type AddonManifest,
	type CapabilityRequest
} from '../src/index';

function manifest(capabilities: CapabilityRequest): AddonManifest {
	return {
		id: 'com.reasonance.test',
		slug: 'test',
		name: 'Test',
		version: '0.0.0',
		contract: '^0.2.0',
		capabilities,
		trust: 'first-party'
	};
}

describe('MockHost — permission enforcement', () => {
	it('denies an undeclared capability', () => {
		const host = new MockHost(manifest({}));
		expect(() => host.context.contribute(() => ({ text: 'x' }))).toThrow(CapabilityError);
	});

	it('tools:observe is not enough for gate', () => {
		const host = new MockHost(manifest({ tools: ['observe'] }));
		expect(() => host.tools.observe(() => {})).not.toThrow();
		expect(() => host.tools.gate(() => ({ action: 'allow' }))).toThrow(CapabilityError);
	});

	it('files:read is not enough for write', async () => {
		const host = new MockHost(manifest({ files: 'read' }), { files: { 'a.txt': 'hello' } });
		expect(await host.files.read('a.txt')).toBe('hello');
		await expect(host.files.write('a.txt', 'x')).rejects.toBeInstanceOf(CapabilityError);
	});

	it('ui: only the declared slot is granted', () => {
		const host = new MockHost(manifest({ ui: ['panel'] }));
		expect(() => host.ui.registerPanel({ slot: 'panel', title: 'P', view: null })).not.toThrow();
		expect(() => host.ui.registerPanel({ slot: 'status-item', title: 'S', view: null })).toThrow(
			CapabilityError
		);
	});

	it('files: path traversal is rejected', async () => {
		const host = new MockHost(manifest({ files: 'read' }), { files: { 'a.txt': 'x' } });
		await expect(host.files.read('../secrets')).rejects.toThrow();
	});
});

describe('MockHost — composable context (decision §7.4)', () => {
	it('collects fragments ordered by priority (desc)', async () => {
		const host = new MockHost(manifest({ context: true }));
		host.context.contribute(() => ({ text: 'low', priority: 1 }));
		host.context.contribute(() => ({ text: 'high', priority: 10 }));
		const frags = await host.context.collect({ id: 's1' });
		expect(frags.map((f) => f.text)).toEqual(['high', 'low']);
	});
});

describe('MockHost — tools gate', () => {
	it('the first deny wins', async () => {
		const host = new MockHost(manifest({ tools: ['gate'] }));
		host.tools.gate((c) =>
			c.name === 'rm' ? { action: 'deny', reason: 'dangerous' } : { action: 'allow' }
		);
		const d = await host.tools.emit({ session: 's1', name: 'rm', input: {}, phase: 'pre' });
		expect(d.action).toBe('deny');
	});

	it('post is not gateable: always allow', async () => {
		const host = new MockHost(manifest({ tools: ['gate'] }));
		host.tools.gate(() => ({ action: 'deny', reason: 'no' }));
		const d = await host.tools.emit({ session: 's1', name: 'rm', input: {}, phase: 'post' });
		expect(d.action).toBe('allow');
	});
});

describe('MockHost — sessions (the 5th verb)', () => {
	it('spawn requires the permission and records the request', async () => {
		const denied = new MockHost(manifest({}));
		await expect(denied.sessions.spawn({ prompt: 'hello' })).rejects.toBeInstanceOf(
			CapabilityError
		);

		const host = new MockHost(manifest({ sessions: 'spawn' }));
		const res = await host.sessions.spawn({ prompt: 'hello', label: 'a' });
		expect(res.ok).toBe(true);
		expect(res.output).toBe('hello');
		expect(host.sessions.spawned).toHaveLength(1);
	});

	it('coordinate requires the coordinate level, spawn is not enough', async () => {
		const spawnOnly = new MockHost(manifest({ sessions: 'spawn' }));
		await expect(spawnOnly.sessions.coordinate([{ prompt: 'a' }])).rejects.toBeInstanceOf(
			CapabilityError
		);

		const host = new MockHost(manifest({ sessions: 'coordinate' }));
		const out = await host.sessions.coordinate([{ prompt: 'a' }, { prompt: 'b' }]);
		expect(out.map((r) => r.output)).toEqual(['a', 'b']);
	});
});

describe('MockHost — net (the 6th verb)', () => {
	it('search requires the permission and records the query', async () => {
		const denied = new MockHost(manifest({}));
		await expect(denied.net.search('x')).rejects.toBeInstanceOf(CapabilityError);

		const host = new MockHost(manifest({ net: 'search' }), {
			searchResults: () => [{ title: 'T', url: 'https://x/', snippet: 's' }]
		});
		const r = await host.net.search('best stack 2026');
		expect(r).toHaveLength(1);
		expect(host.net.searched).toEqual(['best stack 2026']);
	});

	it('net:search is not enough for fetch', async () => {
		const host = new MockHost(manifest({ net: 'search' }));
		await expect(host.net.fetch('https://example.com/')).rejects.toBeInstanceOf(CapabilityError);
	});

	it('fetch enforces the allowlist', async () => {
		const host = new MockHost(manifest({ net: 'fetch' }), { allowlist: ['gateway.example.com'] });
		await expect(host.net.fetch('https://evil.com/x')).rejects.toThrow();
		const ok = await host.net.fetch('https://gateway.example.com/upload', {
			method: 'POST',
			body: '{}'
		});
		expect(ok.status).toBe(200);
	});
});
