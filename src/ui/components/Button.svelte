<script lang="ts">
	import type { HTMLButtonAttributes } from "svelte/elements"

	const { children, ...rest }: HTMLButtonAttributes = $props()
</script>

<button {...rest}>
	{@render children?.()}
</button>

<style>
	button {
		display: inline-flex;
		align-items: baseline;
		gap: 0.35rem;
		padding: 0.25rem 0;
		border: 0;
		background: transparent;
		color: rgb(255 255 255 / 80%);
		font: 400 0.8125rem/1.5 system-ui, sans-serif;
		cursor: pointer;
		transition: color 0.15s ease;
	}

	button:hover,
	button:focus-visible,
	button[aria-expanded="true"] {
		color: white;
	}

	button:focus-visible {
		outline: 1px solid currentColor;
		outline-offset: 3px;
	}

	button:disabled {
		cursor: default;
		opacity: 0.4;
	}
</style>
