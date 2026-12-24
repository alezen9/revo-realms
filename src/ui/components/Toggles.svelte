<script lang="ts">
	import { onMount } from "svelte"
	import Button from "./Button.svelte"
	import { gameClock } from "../../engine/loop/GameClock"
	import CreditsDialog from "./CreditsDialog.svelte"

	let isCreditsDialogOpen = $state(false)

	const setCreditsDialogOpen = (isOpen: boolean) => {
		if (isCreditsDialogOpen === isOpen) return
		isCreditsDialogOpen = isOpen
		gameClock.setSlowMotionEnabled(isOpen)
	}

	const onCreditsClick = (e: MouseEvent) => {
		e.stopPropagation()
		setCreditsDialogOpen(!isCreditsDialogOpen)
	}

	onMount(() => {
		return () => {
			if (isCreditsDialogOpen) gameClock.setSlowMotionEnabled(false)
		}
	})
</script>

<div class="toggles">
	<Button
		aria-haspopup="dialog"
		aria-expanded={isCreditsDialogOpen}
		onclick={onCreditsClick}
	>
		Credits
	</Button>
	<CreditsDialog
		isShown={isCreditsDialogOpen}
		onclose={() => setCreditsDialogOpen(false)}
	/>
</div>

<style>
	div.toggles {
		position: fixed;
		top: 1rem;
		right: 1rem;
		display: flex;
		gap: 1rem;
		pointer-events: auto;
	}
</style>
