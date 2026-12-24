<script lang="ts">
	import Compass from "./components/Compass.svelte"
	import KeyboardHints from "./components/KeyboardHints.svelte"
	import LoadingScreen from "./components/LoadingScreen.svelte"
	import MonitoringPanel from "./components/MonitoringPanel.svelte"
	import Toggles from "./components/Toggles.svelte"
	import WindIcon from "./components/WindIcon.svelte"
	import LandmarksMenu from "./components/LandmarksMenu.svelte"
	import WipBadge from "./components/WipBadge.svelte"

	let isLandmarksOpen = $state(false)
</script>

<div class="ui-root">
	<Toggles />
	<MonitoringPanel />
	<WipBadge />
	<Compass />
	<KeyboardHints bind:isLandmarksOpen />
	<LoadingScreen />
	<WindIcon />
	<LandmarksMenu bind:isVisible={isLandmarksOpen} />
</div>

<style>
	.ui-root {
		position: fixed;
		inset: 0;
		pointer-events: none; /* pass-through by default */
	}
	/* Any child that needs interaction should set pointer-events:auto */
</style>
