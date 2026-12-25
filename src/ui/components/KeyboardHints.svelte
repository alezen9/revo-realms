<script lang="ts">
	import { onMount } from "svelte"
	import { eventBus } from "../../engine/events/EventBus"
	import { gameClock } from "../../engine/time/GameClock"
	import Button from "./Button.svelte"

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
		type="button"
		popovertarget="landmarks-menu"
		aria-keyshortcuts="L"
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

	:global(body:has(#landmarks-menu:popover-open) #landmarks-trigger) {
		color: white;
	}

	span {
		font-size: 0.75rem;
		opacity: 0.65;
	}
</style>
