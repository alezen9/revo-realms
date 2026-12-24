<script lang="ts">
	import Link from "./Link.svelte"

	const {
		name,
		href,
		author,
		authorHref,
		license,
		licenseHref,
		description,
	}: {
		name: string
		href?: string
		author?: string
		authorHref?: string
		license: string
		licenseHref: string
		description?: string
	} = $props()
</script>

<li>
	<h4>
		{#if href}
			<Link {href}>{name}</Link>
		{:else}
			{name}
		{/if}
	</h4>
	<span class="license"><Link href={licenseHref}>{license}</Link></span>
	{#if author}
		<p class="author">
			by
			{#if authorHref}
				<Link href={authorHref}>{author}</Link>
			{:else}
				{author}
			{/if}
		</p>
	{/if}
	{#if description}
		<p class="description">{description}</p>
	{/if}
</li>

<style>
	li {
		display: grid;
		grid-template-columns: minmax(0, 3fr) minmax(max-content, 1fr);
		align-items: baseline;
		gap: 0.2rem 1rem;
	}

	h4,
	.author,
	.description {
		grid-column: 1;
	}

	h4 {
		font-size: 1rem;
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	.author,
	.license {
		font-size: 0.8125rem;
		color: #ccc8c2;
	}

	.license {
		grid-column: 2;
		grid-row: 1;
		justify-self: end;
		white-space: nowrap;
	}

	.description {
		font-size: 0.875rem;
		color: #ccc8c2;
		overflow-wrap: anywhere;
	}

	@media (max-width: 30rem) {
		.description {
			grid-column: 1 / -1;
		}
	}
</style>
