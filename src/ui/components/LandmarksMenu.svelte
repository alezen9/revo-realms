<script lang="ts">
	import { onMount } from "svelte"
	import { eventBus } from "../../engine/events/EventBus"
	import { gameClock } from "../../engine/time/GameClock"
	import { landmarks, type Landmark } from "../../world/Landmarks"
	import LandmarkItem from "./LandmarkItem.svelte"

	let items = $state<Landmark[]>([])
	let activeId = $state<string | null>(null)
	let menu: HTMLDivElement

	onMount(() => eventBus.on("wind-target-change", id => {
		activeId = id
		if (id) menu.hidePopover()
	}))
</script>

<svelte:window onkeydown={event => {
	if (event.code === "KeyL" && !event.repeat && !document.querySelector("dialog:modal"))
		menu.togglePopover()
}} />

<div
	id="landmarks-menu"
	class="menu"
	popover="auto"
	role="region"
	aria-label="Landmarks"
	bind:this={menu}
	onwheel={event => event.stopPropagation()}
	onbeforetoggle={event => {
		if (event.newState === "open") items = landmarks.getAll()
	}}
	ontoggle={event => {
		const isSlowMotionEnabled = event.newState === "open"
		// Opening a modal can dismiss the popover after the dialog's toggle event.
		if (!isSlowMotionEnabled && document.querySelector("dialog:modal")) return
		gameClock.setSlowMotionEnabled(isSlowMotionEnabled)

		if (isSlowMotionEnabled) {
			const item = menu.querySelector<HTMLButtonElement>("[data-active]") ??
				menu.querySelector<HTMLButtonElement>("button")
			item?.focus()
		} else {
			// Space should jump rather than reopen the menu after returning to the game.
			document.querySelector<HTMLButtonElement>("#landmarks-trigger:focus")?.blur()
		}
	}}
>
	<ul>
		{#each items as landmark (landmark.id)}
			<LandmarkItem
				{landmark}
				isActive={activeId === landmark.id}
				onclick={() => eventBus.emit("landmark-select", landmark.id)}
			/>
		{/each}
	</ul>
</div>

<style>
	.menu {
		position: fixed;
		inset: 0 auto 0 0;
		margin: 0;
		border: 0;
		width: 50%;
		height: 100%;
		box-sizing: border-box;
		padding: 2rem;
		align-items: flex-end;
		background: linear-gradient(to right, rgb(0 0 0 / 75%), transparent);
		pointer-events: none;
	}

	.menu:popover-open {
		display: flex;
	}

	.menu::backdrop {
		background: transparent;
		pointer-events: none;
	}

	.menu::before {
		content: "";
		position: absolute;
		inset: 0;
		backdrop-filter: blur(8px);
		mask-image: radial-gradient(circle min(50vw, 100vh) at bottom left, black 10%, transparent 90%);
		pointer-events: none;
	}

	ul {
		position: relative;
		width: 100%;
		max-width: 18rem;
		max-height: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
		border-left: 1px solid rgb(255 255 255 / 14%);
		pointer-events: auto;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		scrollbar-color: rgb(255 255 255 / 20%) transparent;
	}
</style>
