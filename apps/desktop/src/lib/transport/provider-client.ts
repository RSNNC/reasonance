import { invoke } from '@tauri-apps/api/core';
import type { ApiProviderId, ProviderModelInfo } from '../preferences.svelte';

/**
 * Client dei comandi Tauri del trasporto API multi-provider (#102). La chiave
 * viaggia SOLO in andata (salvataggio): non esiste un comando che la restituisca.
 */
export interface ProviderClient {
	/** C'è una chiave salvata nel keychain per il provider? */
	keyStatus(provider: ApiProviderId): Promise<boolean>;
	/** Testa la chiave contro il provider e la salva se valida; ritorna i modelli.
	 *  Per `custom` serve anche la base URL dell'endpoint OpenAI-compatibile. */
	setKey(provider: ApiProviderId, key: string, baseUrl?: string): Promise<ProviderModelInfo[]>;
	/** Rimuove la chiave del provider dal keychain. */
	clearKey(provider: ApiProviderId): Promise<void>;
	/** Modelli disponibili con la chiave salvata (refresh dal provider). */
	models(provider: ApiProviderId): Promise<ProviderModelInfo[]>;
	/** La base URL salvata dell'endpoint personalizzato (per mostrarla in Opzioni). */
	customBase(): Promise<string | null>;
}

/** Forma serializzata da Rust (`api_transport::key::ProviderModel`, camelCase). */
interface RustProviderModel {
	id: string;
	displayName: string;
	maxOutputTokens: number;
	adaptive: boolean;
}

const toInfo = (m: RustProviderModel): ProviderModelInfo => ({
	id: m.id,
	displayName: m.displayName
});

export const providerClient: ProviderClient = {
	keyStatus: (provider) => invoke<boolean>('provider_key_status', { provider }),
	async setKey(provider, key, baseUrl) {
		const models = await invoke<RustProviderModel[]>('provider_set_key', {
			provider,
			key,
			baseUrl: baseUrl ?? null
		});
		return models.map(toInfo);
	},
	clearKey: (provider) => invoke('provider_clear_key', { provider }),
	async models(provider) {
		const models = await invoke<RustProviderModel[]>('provider_models', { provider });
		return models.map(toInfo);
	},
	customBase: () => invoke<string | null>('provider_custom_base')
};
