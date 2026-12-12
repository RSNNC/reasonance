import { invoke } from '@tauri-apps/api/core';
import { appDataDir, join } from '@tauri-apps/api/path';

/**
 * Client dei comandi Tauri delle cartelle di progetto (#102, fondazione Fetta B).
 * Iniettabile nei componenti per i test (senza Tauri).
 */
export interface ProjectClient {
	/** Radice corrente delle cartelle di progetto (stringa vuota = default dell'app). */
	getRoot(): Promise<string>;
	/**
	 * La radice predefinita dell'app: quella che torna con `setRoot('')`. Serve a sapere se la radice di adesso è già lei
	 * («Rimetti quella predefinita» si offre solo quando non lo è). Assente = non si sa, e il comando si offre sempre.
	 */
	getDefaultRoot?(): Promise<string>;
	/** Imposta la radice (vuota = ripristina il default). */
	setRoot(root: string): Promise<void>;
	/** Apre il dialog di scelta cartella; `null` se annullato. */
	pickFolder(): Promise<string | null>;
	/** Rinomina la cartella di progetto; ritorna il nuovo path. */
	rename(currentPath: string, newName: string): Promise<string>;
}

/**
 * La cartella dei progetti di serie è `projects` dentro la cartella dati dell'app (`project.rs`, `resolve_root`): la regola
 * è là, e `tests/radice-predefinita.test.ts` fallisce se là cambia e qui no.
 */
export const CARTELLA_DI_SERIE = 'projects';

export const projectClient: ProjectClient = {
	getRoot: () => invoke<string>('project_root_get'),
	getDefaultRoot: async () => join(await appDataDir(), CARTELLA_DI_SERIE),
	setRoot: (root) => invoke('project_root_set', { root }),
	pickFolder: () => invoke<string | null>('pick_project_folder'),
	rename: (currentPath, newName) => invoke<string>('project_rename', { currentPath, newName })
};
