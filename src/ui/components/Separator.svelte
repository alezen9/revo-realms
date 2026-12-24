<script lang="ts">
	import type { Snippet } from "svelte"

	const { children }: { children?: Snippet } = $props()
</script>

{#if children}
	<div class="separator">
		{@render children()}
	</div>
{:else}
	<hr />
{/if}

<style>
	.separator {
		display: flex;
		align-items: center;
		gap: 1.25rem;
		text-align: center;
	}

	.separator::before,
	.separator::after {
		content: "";
		flex: 1;
		height: 1px;
		background: #ffffff30;
	}

	hr {
		border: 0;
		border-top: 1px solid #ffffff30;
		margin: 0;
	}
</style>
