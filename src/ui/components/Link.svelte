<script lang="ts">
	import type { HTMLAnchorAttributes } from "svelte/elements"

	const {
		children,
		target = "_blank",
		rel = "noopener noreferrer",
		...rest
	}: HTMLAnchorAttributes = $props()
</script>

<a {target} {rel} {...rest}>
	{@render children?.()}
</a>

<style>
	a {
		color: inherit;
		text-decoration: underline;
		text-decoration-color: #ffffff60;
		text-underline-offset: 0.2em;
	}

	a:hover {
		text-decoration-color: currentColor;
	}

	a:focus-visible {
		outline: 2px solid currentColor;
		outline-offset: 4px;
	}
</style>
