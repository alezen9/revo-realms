<script lang="ts">
	import { onMount } from "svelte"
	import { eventBus } from "../../engine/events/EventBus"
	import { gameClock } from "../../engine/time/GameClock"
	import { landmarks, type Landmark } from "../../world/Landmarks"
	import LandmarkItem from "./LandmarkItem.svelte"

	let { isVisible = $bindable(false) }: { isVisible: boolean } = $props()
	let items = $state<Landmark[]>([])
	let activeId = $state<string | null>(null)
	let menu = $state.raw<HTMLDivElement | null>(null)

	const close = () => {
		isVisible = false
		document.getElementById("landmarks-trigger")?.focus({ preventScroll: true })
	}

	const onKeyDown = (event: KeyboardEvent) => {
		if (event.code === "KeyL" && !event.repeat) {
			if (isVisible) close()
			else isVisible = true
		} else if (isVisible && event.code === "Escape") {
			close()
		}
	}

	const onPointerDown = (event: PointerEvent) => {
		if (isVisible && event.target instanceof Node && !menu?.contains(event.target))
			isVisible = false
	}

	onMount(() => {
		const unsubscribe = eventBus.on("wind-target-change", id => {
			activeId = id
			if (id && isVisible) close()
		})

		window.addEventListener("keydown", onKeyDown)
		window.addEventListener("pointerdown", onPointerDown)

		return () => {
			unsubscribe()
			window.removeEventListener("keydown", onKeyDown)
			window.removeEventListener("pointerdown", onPointerDown)
		}
	})

	$effect(() => {
		if (isVisible) items = landmarks.getAll()
	})

	$effect(() => {
		if (!isVisible) return
		gameClock.setSlowMotionEnabled(true)
		return () => gameClock.setSlowMotionEnabled(false)
	})

	$effect(() => {
		if (!isVisible || !menu || !items.length) return
		const item = menu.querySelector<HTMLButtonElement>("[data-active]") ??
			menu.querySelector<HTMLButtonElement>("button")
		item?.focus()
	})
</script>

{#if isVisible}
	<div
		id="landmarks-menu"
		class="menu"
		role="region"
		aria-label="Landmarks"
		bind:this={menu}
		onwheel={event => event.stopPropagation()}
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
{/if}

<style>
	.menu {
		position: fixed;
		left: 0;
		bottom: 0;
		width: 50%;
		height: 100%;
		box-sizing: border-box;
		padding: 2rem;
		display: flex;
		align-items: flex-end;
		background: linear-gradient(to right, rgb(0 0 0 / 75%), transparent);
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
