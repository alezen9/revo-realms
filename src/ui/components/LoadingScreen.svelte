<script lang="ts">
	import { onMount } from "svelte"
	import { fade } from "svelte/transition"
	import { eventBus } from "../../engine/events/EventBus"
	import type { LoadingFailure } from "../../engine/events/EventBus"

	let coreProgress = $state(0)
	let resourcesProgress = $state(0)
	let failure = $state<LoadingFailure | null>(null)

	onMount(() => eventBus.on("engine-loading-core-progress", percentage => {
		coreProgress = percentage
	}))

	onMount(() => eventBus.on("engine-loading-resources-progress", percentage => {
		resourcesProgress = percentage
	}))

	onMount(() => eventBus.on("engine-loading-failed", loadingFailure => {
		failure ??= loadingFailure ?? {
			headline: "Something went wrong",
			hint: "Please reload the page to try again",
		}
	}))
</script>

{#if failure}
	<div class="screen failed" in:fade={{ duration: 600 }}>
		<span class="headline">{failure.headline}</span>
		<span class="hint">{failure.hint}</span>
	</div>
{:else}
	<div class={["screen progress", { loaded: coreProgress === 100 }]}>
		{Math.floor((coreProgress + resourcesProgress) / 2)}%
	</div>
{/if}

<style>
	.screen {
		color: white;
		background:
			radial-gradient(125% 100% at 12% 16%, rgba(48, 82, 64, 0.44), transparent 58%),
			radial-gradient(110% 90% at 85% 82%, rgba(46, 75, 88, 0.2), transparent 62%),
			linear-gradient(155deg, #0d1410 0%, #1f2426 48%, #151b1d 100%);
		position: fixed;
		inset: 0;
		z-index: 30;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 0.4em;
		font-size: 5em;
		-webkit-font-smoothing: antialiased;
		-moz-osx-font-smoothing: grayscale;
	}

	.progress {
		font-family: "Inter", sans-serif;
		font-variant-numeric: tabular-nums;
		transition: 1s linear 80ms;
		transition-property: opacity, visibility;
	}

	.loaded {
		opacity: 0;
		visibility: hidden;
	}

	.failed {
		font-family:
			"Gill Sans", "Gill Sans MT", Calibri, "Trebuchet MS", sans-serif;
		background:
			radial-gradient(125% 100% at 12% 16%, rgba(120, 42, 42, 0.5), transparent 58%),
			radial-gradient(110% 90% at 85% 82%, rgba(88, 46, 46, 0.28), transparent 62%),
			linear-gradient(155deg, #180d0d 0%, #2b1a1a 48%, #1d1414 100%);
		padding: 1em;
		text-align: center;
	}

	.headline {
		font-size: 0.4em;
	}

	.hint {
		font-size: 0.22em;
		opacity: 0.75;
	}
</style>
