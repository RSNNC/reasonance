import { describe, it, expect } from 'vitest';
import {
	MockHost,
	CapabilityError,
	ToolSpecError,
	MAX_SCHEMA_DEPTH,
	MAX_TOOL_DESCRIPTION_LENGTH,
	TOOL_NAME_RE,
	namespacedToolName,
	validateToolSpec,
	type AddonManifest,
	type CapabilityRequest,
	type ToolSpec
} from '../src/index';

function manifest(capabilities: CapabilityRequest, slug = 'test'): AddonManifest {
	return {
		id: 'com.reasonance.test',
		slug,
		name: 'Test',
		version: '0.0.0',
		contract: '^0.2.0',
		capabilities,
		trust: 'first-party'
	};
}

const spec: ToolSpec = {
	name: 'lookup',
	description: 'Look something up.',
	inputSchema: {
		type: 'object',
		properties: { query: { type: 'string', description: 'What to look for.' } },
		required: ['query']
	}
};

describe('validateToolSpec — the portable subset', () => {
	it('accepts a spec built from the intersection', () => {
		expect(() => validateToolSpec(spec)).not.toThrow();
	});

	// The whole reason the dialect is restricted: these are legal JSON Schema and NOT portable.
	// Each one is rejected by at least one provider we support (see tool-spec.ts for the table).
	it.each([
		['oneOf', { oneOf: [{ type: 'string' }] }],
		['allOf', { allOf: [{ type: 'string' }] }],
		['anyOf', { anyOf: [{ type: 'string' }] }],
		['$ref', { $ref: '#/defs/x' }],
		['nullable', { type: 'string', nullable: true }],
		['default', { type: 'string', default: 'x' }],
		['format', { type: 'string', format: 'uri' }],
		['pattern', { type: 'string', pattern: '^a' }],
		['const', { type: 'string', const: 'a' }],
		['additionalProperties', { type: 'string', additionalProperties: false }]
	])('rejects `%s` in a property', (_label, property) => {
		expect(() =>
			validateToolSpec({
				...spec,
				inputSchema: { type: 'object', properties: { bad: property } }
			})
		).toThrow(ToolSpecError);
	});

	it('names the provider that would reject it, not just "invalid"', () => {
		try {
			validateToolSpec({
				...spec,
				inputSchema: { type: 'object', properties: { bad: { oneOf: [{ type: 'string' }] } } }
			});
			expect.unreachable('should have thrown');
		} catch (e) {
			expect((e as ToolSpecError).message).toContain('Gemini');
			expect((e as ToolSpecError).path).toBe('spec.inputSchema.properties.bad');
		}
	});

	it('rejects a numeric enum (Gemini rejects numeric enums)', () => {
		expect(() =>
			validateToolSpec({
				...spec,
				inputSchema: { type: 'object', properties: { n: { type: 'integer', enum: [1, 2] } } }
			})
		).toThrow(ToolSpecError);
	});

	it('accepts a string enum', () => {
		expect(() =>
			validateToolSpec({
				...spec,
				inputSchema: { type: 'object', properties: { m: { type: 'string', enum: ['a', 'b'] } } }
			})
		).not.toThrow();
	});

	it('rejects `required` naming a property that does not exist', () => {
		expect(() =>
			validateToolSpec({
				...spec,
				inputSchema: { type: 'object', properties: { a: { type: 'string' } }, required: ['b'] }
			})
		).toThrow(/not in `properties`/);
	});

	it('rejects a root schema that is not an object', () => {
		expect(() => validateToolSpec({ ...spec, inputSchema: { type: 'string' } })).toThrow(
			ToolSpecError
		);
	});

	it('rejects a name outside the intersection regex', () => {
		// Legal over MCP (dots allowed), rejected by the Anthropic API → not portable.
		expect(TOOL_NAME_RE.test('my.tool')).toBe(false);
		expect(() => validateToolSpec({ ...spec, name: 'my.tool' })).toThrow(ToolSpecError);
	});

	it('rejects an empty description (the model picks the tool by it)', () => {
		expect(() => validateToolSpec({ ...spec, description: '   ' })).toThrow(ToolSpecError);
	});

	it('rejects a description over the cap', () => {
		const long = 'x'.repeat(MAX_TOOL_DESCRIPTION_LENGTH + 1);
		expect(() => validateToolSpec({ ...spec, description: long })).toThrow(ToolSpecError);
	});

	it('rejects a schema nested deeper than the cap', () => {
		let node: unknown = { type: 'string' };
		for (let i = 0; i <= MAX_SCHEMA_DEPTH + 1; i++) {
			node = { type: 'object', properties: { child: node } };
		}
		expect(() => validateToolSpec({ ...spec, inputSchema: node })).toThrow(/nested deeper/);
	});

	it('validates values that TypeScript never saw (third-party add-ons ship compiled)', () => {
		expect(() => validateToolSpec(null)).toThrow(ToolSpecError);
		expect(() => validateToolSpec('a tool')).toThrow(ToolSpecError);
		expect(() => validateToolSpec({})).toThrow(ToolSpecError);
	});
});

describe('namespacedToolName — collisions are impossible by construction', () => {
	it('prefixes with the add-on slug', () => {
		expect(namespacedToolName('framework', 'run_wp')).toBe('framework__run_wp');
	});

	it('produces a name that is still valid under the intersection regex', () => {
		expect(TOOL_NAME_RE.test(namespacedToolName('framework', 'run_wp'))).toBe(true);
	});

	it('rejects a slug with characters illegal in a tool name', () => {
		// The manifest `id` is reverse-DNS — this is exactly why `slug` is a separate field.
		expect(() => namespacedToolName('com.reasonance.framework', 'run')).toThrow(ToolSpecError);
	});

	it('rejects when slug + name overflow the 64-character budget', () => {
		expect(() => namespacedToolName('a'.repeat(40), 'b'.repeat(40))).toThrow(/over the 64/);
	});
});

describe('tools:provide — permission and delivery', () => {
	it('requires the provide permission', () => {
		const host = new MockHost(manifest({ tools: ['observe'] }));
		expect(() => host.tools.provide(spec, () => ({ output: 'x' }))).toThrow(CapabilityError);
	});

	it('provide does NOT grant gate (the powers are orthogonal)', () => {
		const host = new MockHost(manifest({ tools: ['provide'] }));
		expect(() => host.tools.provide(spec, () => ({ output: 'x' }))).not.toThrow();
		expect(() => host.tools.gate(() => ({ action: 'allow' }))).toThrow(CapabilityError);
	});

	it('gate still implies observe', () => {
		const host = new MockHost(manifest({ tools: ['gate'] }));
		expect(() => host.tools.observe(() => {})).not.toThrow();
	});

	it('registers the tool under its namespaced name', () => {
		const host = new MockHost(manifest({ tools: ['provide'] }, 'framework'));
		host.tools.provide(spec, () => ({ output: 'x' }));
		expect([...host.tools.provided.keys()]).toEqual(['framework__lookup']);
	});

	it('validates the spec at registration, not at call time', () => {
		const host = new MockHost(manifest({ tools: ['provide'] }));
		expect(() => host.tools.provide({ ...spec, name: 'bad name' }, () => ({ output: '' }))).toThrow(
			ToolSpecError
		);
	});

	it('refuses the same tool declared twice', () => {
		const host = new MockHost(manifest({ tools: ['provide'] }));
		host.tools.provide(spec, () => ({ output: 'x' }));
		expect(() => host.tools.provide(spec, () => ({ output: 'y' }))).toThrow(/already provided/);
	});

	it('dispose removes the tool', () => {
		const host = new MockHost(manifest({ tools: ['provide'] }));
		const reg = host.tools.provide(spec, () => ({ output: 'x' }));
		reg.dispose();
		expect(host.tools.provided.size).toBe(0);
	});

	it('runs the handler and returns its output', async () => {
		const host = new MockHost(manifest({ tools: ['provide'] }, 'framework'));
		host.tools.provide(spec, (input) => ({ output: `got ${JSON.stringify(input)}` }));
		const out = await host.tools.invoke('framework__lookup', { query: 'x' }, { id: 's1' });
		expect(out.output).toBe('got {"query":"x"}');
	});

	// A contributed tool is not privileged: it passes the same gates as a core tool. This is the
	// bypass VS Code shipped (chat.tools.autoApprove) and then had to file as a bug.
	it('a contributed tool goes through the gates like any other', async () => {
		const host = new MockHost(manifest({ tools: ['provide', 'gate'] }, 'framework'));
		host.tools.provide(spec, () => ({ output: 'ran' }));
		host.tools.gate(() => ({ action: 'deny', reason: 'blocked by policy' }));
		const out = await host.tools.invoke('framework__lookup', { query: 'x' }, { id: 's1' });
		expect(out.isError).toBe(true);
		expect(out.output).toBe('blocked by policy');
	});
});

describe('restrictedTo — portable by default', () => {
	it('a portable add-on declares nothing', () => {
		expect(manifest({ tools: ['provide'] }).restrictedTo).toBeUndefined();
	});

	it('an add-on that targets some CLIs says so explicitly', () => {
		const m: AddonManifest = {
			...manifest({ tools: ['provide'] }),
			restrictedTo: { clis: ['claude'] }
		};
		expect(m.restrictedTo?.clis).toEqual(['claude']);
		// providers omitted ⇒ no restriction on the API transport
		expect(m.restrictedTo?.providers).toBeUndefined();
	});
});
