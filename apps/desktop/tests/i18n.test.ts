import { describe, test, expect, afterEach } from 'vitest';
import { m } from '../src/lib/paraglide/messages.js';
import {
	baseLocale,
	locales,
	getTextDirection,
	overwriteGetLocale
} from '../src/lib/paraglide/runtime.js';
import { pickGreeting } from '../src/lib/chat/greetings';

// Ogni test riporta la lingua alla base per non contaminare gli altri.
afterEach(() => overwriteGetLocale(() => baseLocale));

describe('predisposizione multilingua (Paraglide)', () => {
	test('italiano è la lingua base, inglese è fra le locali predisposte', () => {
		expect(baseLocale).toBe('it');
		expect(locales).toContain('it');
		expect(locales).toContain('en');
	});

	test('i messaggi rendono nella lingua attiva', () => {
		overwriteGetLocale(() => 'it');
		expect(m.home_greeting_9()).toBe('Cosa hai in mente?');
		overwriteGetLocale(() => 'en');
		expect(m.home_greeting_9()).toBe('What’s on your mind?');
	});

	test('pickGreeting segue la lingua attiva (nessun incipit italiano quando è EN)', () => {
		overwriteGetLocale(() => 'en');
		const enSet = new Set<string>([
			m.home_greeting_1(),
			m.home_greeting_2(),
			m.home_greeting_3(),
			m.home_greeting_4(),
			m.home_greeting_5(),
			m.home_greeting_6(),
			m.home_greeting_7(),
			m.home_greeting_8(),
			m.home_greeting_9()
		]);
		const picks = Array.from({ length: 30 }, () => pickGreeting());
		expect(picks.every((p) => enSet.has(p))).toBe(true);
	});

	test('getTextDirection è ltr per it/en (pronto per lingue RTL future)', () => {
		expect(getTextDirection('it')).toBe('ltr');
		expect(getTextDirection('en')).toBe('ltr');
	});
});
