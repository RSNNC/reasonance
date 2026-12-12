<script lang="ts">
	// Con `decorations:false` la finestra NON ha più i bordi di resize del sistema: li ridisegniamo
	// come zone invisibili sui 4 lati + 4 angoli, che delegano al WM via `startResizeDragging`
	// (stessa via del drag della titlebar). Solo nell'app Tauri reale; ignorate da maximized.
	// Solo mouse/touch: il resize da tastiera resta quello del WM (es. KDE: Alt+F3 → Ridimensiona).
	import { inTauri } from '../transport/cli';

	const tauri = inTauri();

	type Dir =
		'North' | 'South' | 'East' | 'West' | 'NorthEast' | 'NorthWest' | 'SouthEast' | 'SouthWest';

	const EDGES: Array<{ dir: Dir; cls: string }> = [
		{ dir: 'North', cls: 'n' },
		{ dir: 'South', cls: 's' },
		{ dir: 'East', cls: 'e' },
		{ dir: 'West', cls: 'w' },
		{ dir: 'NorthEast', cls: 'ne' },
		{ dir: 'NorthWest', cls: 'nw' },
		{ dir: 'SouthEast', cls: 'se' },
		{ dir: 'SouthWest', cls: 'sw' }
	];

	async function resize(dir: Dir, e: MouseEvent): Promise<void> {
		if (e.button !== 0) return;
		e.preventDefault();
		const { getCurrentWindow } = await import('@tauri-apps/api/window');
		const w = getCurrentWindow();
		if (await w.isMaximized()) return; // da massimizzata non si ridimensiona
		await w.startResizeDragging(dir);
	}
</script>

{#if tauri}
	<!-- Zone puramente da puntatore: invisibili all'albero accessibile e alla tastiera. -->
	<div class="edges" aria-hidden="true">
		{#each EDGES as { dir, cls } (dir)}
			<div class="edge {cls}" role="presentation" onmousedown={(e) => resize(dir, e)}></div>
		{/each}
	</div>
{/if}

<style>
	.edges {
		position: fixed;
		inset: 0;
		z-index: 100; /* sopra ogni foglio del disegno (al più 50) */
		pointer-events: none;
	}
	.edge {
		position: absolute;
		pointer-events: auto;
	}
	/* le zone sui lati e sugli angoli: lo spessore e gli scarti sono token del disegno (`--finestra-presa…`, percorso-v1.8.17) */
	.n {
		top: 0;
		left: var(--finestra-presa-scarto);
		right: var(--finestra-presa-scarto);
		height: var(--finestra-presa);
		cursor: n-resize;
	}
	.s {
		bottom: 0;
		left: var(--finestra-presa-scarto);
		right: var(--finestra-presa-scarto);
		height: var(--finestra-presa);
		cursor: s-resize;
	}
	.e {
		right: 0;
		top: var(--finestra-presa-scarto);
		bottom: var(--finestra-presa-scarto);
		width: var(--finestra-presa);
		cursor: e-resize;
	}
	.w {
		left: 0;
		top: var(--finestra-presa-scarto);
		bottom: var(--finestra-presa-scarto);
		width: var(--finestra-presa);
		cursor: w-resize;
	}
	.ne,
	.nw,
	.se,
	.sw {
		width: var(--finestra-presa-angolo);
		height: var(--finestra-presa-angolo);
	}
	.ne {
		top: 0;
		right: 0;
		cursor: ne-resize;
	}
	.nw {
		top: 0;
		left: 0;
		cursor: nw-resize;
	}
	.se {
		bottom: 0;
		right: 0;
		cursor: se-resize;
	}
	.sw {
		bottom: 0;
		left: 0;
		cursor: sw-resize;
	}
</style>
