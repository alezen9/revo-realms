<script lang="ts">
	import type { Landmark } from "../../world/Landmarks"
	import IconAxe from "./icons/IconAxe.svelte"
	import IconDragonBall from "./icons/IconDragonBall.svelte"
	import IconFire from "./icons/IconFire.svelte"
	import IconFlag from "./icons/IconFlag.svelte"
	import IconFootball from "./icons/IconFootball.svelte"
	import IconSword from "./icons/IconSword.svelte"
	import IconWater from "./icons/IconWater.svelte"

	const { landmark, isActive, onclick }: {
		landmark: Landmark
		isActive: boolean
		onclick: VoidFunction
	} = $props()

	const icons = {
		axe: IconAxe,
		dragonball: IconDragonBall,
		fire: IconFire,
		flag: IconFlag,
		football: IconFootball,
		sword: IconSword,
		water: IconWater,
	}

	const Icon = $derived(icons[landmark.icon])
</script>

<li>
	<button
		type="button"
		data-active={isActive ? "" : undefined}
		aria-pressed={isActive}
		onkeydown={event => {
			if (event.code === "Space") event.stopPropagation()
		}}
		{onclick}
	>
		<span class="icon" aria-hidden="true"><Icon size="1.25rem" /></span>
		<span>{landmark.name}</span>
	</button>
</li>

<style>
	button {
		display: flex;
		align-items: center;
		gap: 1.5rem;
		width: 100%;
		min-height: 2.5rem;
		padding: 0.5rem 1.25rem;
		border: 0;
		outline: none;
		background: transparent;
		color: rgb(255 255 255 / 65%);
		font: 400 0.8125rem/1.5 system-ui, sans-serif;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		text-align: left;
		cursor: pointer;
		transition: color 0.15s ease;
	}

	button:hover,
	button:focus-visible {
		color: white;
	}

	button[data-active] {
		color: #c8dcb3;
	}

	.icon {
		display: grid;
		place-items: center;
		flex-shrink: 0;
	}
</style>
