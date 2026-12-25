<script lang="ts">
	import Button from "./Button.svelte"
	import CreditsDialog from "./CreditsDialog.svelte"
</script>

<div class="toggles">
	<Button id="credits-trigger" type="button" aria-haspopup="dialog" commandfor="credits" command="show-modal">
		Credits
	</Button>
	<CreditsDialog />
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
