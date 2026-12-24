<script lang="ts">
	import { onMount } from "svelte"
	import { eventBus } from "../../engine/events/EventBus"
	import { gameClock } from "../../engine/loop/GameClock"
	import Button from "./Button.svelte"

	let { isLandmarksOpen = $bindable(false) }: { isLandmarksOpen: boolean } = $props()
	let isPaused = $state(gameClock.isPaused)

	onMount(() => {
		isPaused = gameClock.isPaused
		return eventBus.on("engine-pause-change", value => {
			isPaused = value
		})
	})
</script>

<div class="keys" aria-label="Game controls">
	<Button
		id="landmarks-trigger"
		aria-expanded={isLandmarksOpen}
		aria-controls={isLandmarksOpen ? "landmarks-menu" : undefined}
		aria-keyshortcuts="L"
		onpointerdown={event => event.stopPropagation()}
		onclick={() => (isLandmarksOpen = !isLandmarksOpen)}
	>
		Landmarks <span aria-hidden="true">[L]</span>
	</Button>
	<Button aria-keyshortcuts="P" onclick={() => gameClock.togglePause()}>
		{isPaused ? "Resume" : "Pause"} <span aria-hidden="true">[P]</span>
	</Button>
</div>

<style>
	.keys {
		position: fixed;
		left: 1rem;
		top: 1rem;
		display: flex;
		gap: 1.25rem;
		pointer-events: auto;
		user-select: none;
	}

	span {
		font-size: 0.75rem;
		opacity: 0.65;
	}
</style>
