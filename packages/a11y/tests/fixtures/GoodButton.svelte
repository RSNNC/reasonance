<script lang="ts">
	let { label = 'Salva' }: { label?: string } = $props();
</script>

<button type="button" class="btn">{label}</button>

<style>
	.btn {
		min-width: 44px;
		min-height: 44px;
		padding: 0 12px;
		background: #ffffff;
		color: #0d1117; /* contrasto ~16:1 — AA/AAA */
		border: 1px solid #0d1117;
		border-radius: 8px;
		font: inherit;
		cursor: pointer;
	}

	.btn:focus-visible {
		outline: 2px solid #0b6bcb;
		outline-offset: 2px;
	}
</style>
