<script lang="ts">
	import Compass from "./components/Compass.svelte"
	import KeyboardHints from "./components/KeyboardHints.svelte"
	import LoadingScreen from "./components/LoadingScreen.svelte"
	import MonitoringPanel from "./components/MonitoringPanel.svelte"
	import Toggles from "./components/Toggles.svelte"
	import WindIcon from "./components/WindIcon.svelte"
	import RadialMenu from "./components/RadialMenu.svelte"
	import WipBadge from "./components/WipBadge.svelte"
	import type { EventBus } from "../app/EventBus"
	import type { GameClock } from "../app/GameClock"
	import type { Landmarks } from "../world/Landmarks"
	import type { Sound } from "../audio/Sound"
	import type { Wind } from "../world/Wind"

	type Props = {
		eventBus: EventBus
		gameClock: GameClock
		landmarks: Landmarks
		sound: Sound
		wind: Wind
	}

	const { eventBus, gameClock, landmarks, sound, wind }: Props = $props()
</script>

<div class="ui-root">
	<Toggles {eventBus} {gameClock} {sound} />
	<MonitoringPanel {eventBus} />
	<WipBadge />
	<Compass {eventBus} />
	<KeyboardHints />
	<LoadingScreen {eventBus} />
	<WindIcon {eventBus} />
	<RadialMenu {eventBus} {gameClock} {landmarks} {wind} />
</div>

<style>
	.ui-root {
		position: fixed;
		inset: 0;
		pointer-events: none; /* pass-through by default */
	}
	/* Any child that needs interaction should set pointer-events:auto */
</style>
