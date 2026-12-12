import { translateTool, type ToolAction } from '@reasonance/addon-contract';
import { ricetta } from '../transport/recipes';

/** Un uso di uno strumento come lo conserva la chat: il nome e i dati della CLI, e l'azione tradotta (#374). */
export interface UsoStrumento {
	readonly toolName: string;
	readonly input: unknown;
	readonly action?: ToolAction | undefined;
}

/**
 * L'azione di un uso: quella tradotta all'arrivo con la tabella della sua ricetta (#374). Nelle chat salvate prima, che
 * non ce l'hanno, la tabella di Claude: è il vocabolario che l'interfaccia conosceva, quindi quelle chat si leggono come
 * prima (le azioni delle altre CLI restano col loro nome, come allora).
 */
export function azioneDi(uso: UsoStrumento): ToolAction | undefined {
	return uso.action ?? translateTool(ricetta('claude').tools, uso.toolName, uso.input);
}
