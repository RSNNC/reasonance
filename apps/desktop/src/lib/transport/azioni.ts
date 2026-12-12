import { translateTool, type ToolAction, type ToolVocabulary } from '@reasonance/addon-contract';
import type { AgentEvent } from '@reasonance/transport-contract';
import { RICETTE } from './recipes';

/**
 * Le azioni degli agenti nel linguaggio comune (#374): la tabella di ogni CLI sta nella sua ricetta (`tools`), il
 * linguaggio nel contratto (`tool-actions.ts`), e qui il nucleo le applica agli eventi appena arrivano. La persona legge
 * «Scrivo index.html» con qualunque AI, non «Uso write_file»; il nome e i dati originali restano nell'evento.
 */

/**
 * Gli strumenti del canale API sono di Reasonance (`agent_tools.rs`): la loro tabella sta qui, nel nucleo, non in una
 * ricetta. Gli strumenti dell'anteprima (`browser_*`) li riconosce il contratto da sé.
 */
export const VOCABOLARIO_API: ToolVocabulary = {
	names: {
		read_file: { action: 'read-file', fields: { path: 'path' } },
		list_dir: { action: 'list-dir', fields: { path: 'path' } },
		grep: { action: 'search-text', fields: { pattern: 'pattern' } },
		write_file: { action: 'write-file', fields: { path: 'path' } },
		edit_file: { action: 'edit-file', fields: { path: 'path' } },
		bash: { action: 'run-command', fields: { command: 'command' } }
	}
};

const PER_CLI = new Map(RICETTE.map((r) => [r.cliId, r.tools] as const));

/** L'azione di uno strumento usato da `chi` (l'id della ricetta, o `api`). */
export function azioneDi(chi: string, nome: string, input: unknown): ToolAction | undefined {
	const tabella = chi === 'api' ? VOCABOLARIO_API : PER_CLI.get(chi);
	return translateTool(tabella, nome, input);
}

/** L'evento con la sua azione, se è l'uso di uno strumento che la tabella conosce; gli altri eventi passano com'erano. */
export function conAzione(chi: string, evento: AgentEvent): AgentEvent {
	if (evento.type !== 'tool_use') return evento;
	const action = azioneDi(chi, evento.toolName, evento.input);
	return action ? { ...evento, action } : evento;
}
