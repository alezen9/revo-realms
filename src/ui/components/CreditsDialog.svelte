<script lang="ts">
	import type { HTMLDialogAttributes } from "svelte/elements"
	import AssetCredit from "./AssetCredit.svelte"
	import Link from "./Link.svelte"
	import Separator from "./Separator.svelte"

	const { isShown, ...rest }: { isShown: boolean } & HTMLDialogAttributes =
		$props()
	let dialog: HTMLDialogElement

	const stopPropagation = (event: Event) => event.stopPropagation()

	$effect(() => {
		if (isShown && !dialog.open) {
			dialog.showModal()
			dialog.scrollTop = 0
		} else if (!isShown && dialog.open) dialog.close()
	})
</script>

<dialog
	{...rest}
	bind:this={dialog}
	aria-labelledby="credits-title"
	onclick={stopPropagation}
	onkeydown={stopPropagation}
	onwheel={stopPropagation}
>
	<form method="dialog" class="close">
		<button type="submit" aria-label="Close credits" title="Close credits">
			<svg
				viewBox="0 0 24 24"
				width="24"
				height="24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
				stroke-linecap="round"
				aria-hidden="true"
			>
				<path d="M6 6l12 12M18 6L6 18" />
			</svg>
		</button>
	</form>

	<div class="credits-content">
		<header>
			<h1 id="credits-title">Revo Realms</h1>
			<p>A project by Aleksandar Gjoreski</p>
			<Link href="https://github.com/alezen9/revo-realms">GitHub</Link>
		</header>

		<section>
			<Separator><h2>Special thanks</h2></Separator>
			<div class="thanks">
				<h3><Link href="https://www.youtube.com/@BrunoSimon">Bruno Simon</Link></h3>
				<!-- TODO: Confirm the project start date against the Git history. -->
				<p>
					Three.js Journey is where it all started. I absolutely loved Bruno's
					way of teaching, and his course gave me both the knowledge and the
					push I needed to get started. My curiosity took over from there,
					and after a few initial experiments, Revo Realms was born on
					January 2nd, 2025.
				</p>
			</div>
			<div class="thanks">
				<h3><Link href="https://www.youtube.com/@Acerola_t">Acerola</Link></h3>
				<p>
					I love pretty much everything about his content, from the technical
					deep dives into computer graphics to his sense of humour. His videos
					played a fundamental role in the development of my grass system,
					particularly when it came to GPU culling. I've lost count of how many
					times I rewatched those videos back then!
				</p>
			</div>
			<div class="thanks">
				<h3><Link href="https://www.youtube.com/@simondev758">SimonDev</Link></h3>
				<p>
					His videos were invaluable in helping me figure out grass rendering.
					I also love his course, particularly his calm way of explaining
					things and the pace at which he teaches.
				</p>
				<p>
					I'd previously struggled to convert textures to KTX2 on my own, but
					his lesson made the whole process surprisingly easy to understand
					and follow. Nowadays, almost all my textures are in KTX2, and I've
					built my own asset pipeline around it!
				</p>
			</div>
		</section>

		<section>
			<Separator><h2>Asset credits</h2></Separator>
			<div class="thanks">
				<p>
					There are so many things I'd love to learn as part of this project,
					from 3D modelling and texturing to sound design, especially the
					latter. Unfortunately, there are only 24 hours in a day, and one
					has to make a living too!
				</p>
				<p>
					I'm incredibly grateful to all the artists who share their work
					and allow me to focus on other aspects of this project. Not
					because I find their craft any less interesting, but because
					doing everything myself would take far more time than I have.
					Revo wouldn't be what it is today without their generosity.
				</p>
				<p>
					I try to give a little back by sharing what I learn while working
					on this project, which has grown very dear to me. I write technical
					deep dives on <Link href="https://aleksandargjoreski.dev/">my website</Link>,
					freely available to anyone who's curious, just as so many people
					have generously shared their knowledge and work with me.
				</p>
			</div>

			<!-- TODO: Verify original source links and licenses against the art library.
				Confirm the Dragon Slayer source against the original download.
				Find the exact source URLs for CASE and Pine Tree.
				Recheck Yoru's downloaded license, and whether the old axe tree trunk survives.
				Water lily geometry, reeds, seaweed and Dragon Ball meshes were rebuilt in-house;
				verify whether any third-party source material remains, including the flag artwork. -->
			<div class="asset-group">
				<h3>3D models</h3>
				<ul>
					<AssetCredit
						name="Chibi Goku 3D Printable Figure"
						href="https://sketchfab.com/3d-models/chibi-goku-3d-printable-figure-6702f4fb92f44708b442fc66abb18f2d"
						author="layerables"
						authorHref="https://sketchfab.com/layerables"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="I only used the head and tail, heavily reworking and simplifying both for the statue. Beautiful work, hats off!"
					/>
					<AssetCredit
						name="Kratos Axe 2 by b0neheart"
						href="https://sketchfab.com/3d-models/kratos-axe-2-by-b0neheart-94c0fac21cf643908128aed69365e456"
						author="Androzol"
						authorHref="https://sketchfab.com/androzol"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="Almost entirely remodelled with simpler geometry and details baked from the original. Absolutely mesmerizing work!"
					/>
					<AssetCredit
						name="Dragon Slayer [Berserk]"
						href="https://sketchfab.com/3d-models/dragon-slayer-berserk-8014e6c43ce64a58b2efd64ab307bb18"
						author="G.Salmon"
						authorHref="https://sketchfab.com/G_Salmon"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="I rebuilt almost the entire model with simpler geometry and baked the details from the original onto the new mesh."
					/>
					<AssetCredit
						name="Yoru (Mihawk's Sword)"
						href="https://sketchfab.com/3d-models/yoru-mihawks-sword-2f96a16007354a5e8e7c2e1d0f4f2eff"
						author="sergeilihandristov"
						authorHref="https://sketchfab.com/sergeilihandristov"
						license="CC BY-NC 4.0"
						licenseHref="https://creativecommons.org/licenses/by-nc/4.0/"
						description="The guard and handle were heavily simplified, and the original details were baked into new textures, bringing the model down from over 8,700 triangles to just over 700."
					/>
					<AssetCredit
						name="Ichigo's sword"
						href="https://sketchfab.com/3d-models/ichigos-sword-944914d7693e4f9783e6c40036769184"
						author="pouwnnxx"
						authorHref="https://sketchfab.com/pouwnnxx"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="Already a lovely low-poly model. I simplified the grip a little further while preserving the original textures."
					/>
					<AssetCredit
						name="CASE"
						author="HardBread"
						license="CC BY-NC-SA 4.0"
						licenseHref="https://creativecommons.org/licenses/by-nc-sa/4.0/"
						description="Used as the starting point for TARS, with four separate columns, a new brushed-metal finish and custom display textures."
					/>
					<AssetCredit
						name="Pine Tree [Game-ready]"
						author={'Oskar "K1TT3N" Adamczyk'}
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="The original canopy atlas was adapted for the spruce trees in Revo."
					/>
					<AssetCredit
						name="Frog Jump"
						href="https://sketchfab.com/3d-models/frog-jump-a3e1dfd0a6134060a0e23d5772edb42f"
						author="Rukh3D"
						authorHref="https://sketchfab.com/rukh3d"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="Rebuilt as a 180-triangle mesh, replacing the original rig with shape-key animations for the crouch and jump."
					/>
					<AssetCredit
						name="Koi Fish"
						href="https://sketchfab.com/3d-models/koi-fish-236859b809984f52b70c94fd040b9c59"
						author="7PLUS"
						authorHref="https://sketchfab.com/7plus"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="Adapted for the lake, with the original animations removed in favour of procedural swimming."
					/>
					<AssetCredit
						name="Set of Modular Rocks"
						href="https://sketchfab.com/3d-models/set-of-modular-rocks-f435208fadd24363ad285d8e505a794d"
						author="Cleuza Costa"
						authorHref="https://sketchfab.com/CleuzaCosta"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="Simplified the geometry for the lake and used a separate texture for the rock surfaces."
					/>
					<AssetCredit
						name="Campfire"
						href="https://sketchfab.com/3d-models/campfire-c9d956a68c894a92bc5bedd5fed95831"
						author="filthycent"
						authorHref="https://sketchfab.com/filthycent"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="Used as the base for the wood and rocks."
					/>
					<AssetCredit
						name="Football ball"
						href="https://sketchfab.com/3d-models/football-ball-5660a4969d7e4b6f94038ea2ad3cd722"
						author="MechanicRU"
						authorHref="https://sketchfab.com/OlegBochkarevRU"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
					/>
				</ul>
			</div>

			<!-- TODO: Identify the remaining sources of the concrete, butterfly, edelweiss,
				water lily, fire, water normal and noise textures.
				Credit the Yale Bright Star Catalogue (BSC5) used to generate the star map. -->
			<div class="asset-group">
				<h3>Textures</h3>
				<ul>
					<AssetCredit
						name="Poly Haven"
						href="https://polyhaven.com/"
						license="CC0"
						licenseHref="https://creativecommons.org/publicdomain/zero/1.0/"
						description="Used for the dirt, gravel, sand and mud materials on the terrain. An incredible library of textures, freely available to everyone. Thank you for making all of this accessible!"
					/>
					<AssetCredit
						name="Rocks"
						href="https://sketchfab.com/3d-models/rocks-3b2f2fefc2e143af8292689e9c4bb9ec"
						author="AspectStudios"
						authorHref="https://sketchfab.com/AspectStudio"
						license="CC BY 4.0"
						licenseHref="https://creativecommons.org/licenses/by/4.0/"
						description="Used for the surface of the lake rocks."
					/>
				</ul>
			</div>

			<p class="credits-note">
				I'm still updating this list, so some attributions may be missing.
				Revo Realms is a personal, non-commercial project. Third-party
				assets remain subject to their respective licenses.
			</p>
		</section>

		<Separator />

		<div class="dedication">
			<p>And to my niece, who unknowingly started it all.</p>
			<p>Thank you, Anna!</p>
		</div>

		<footer>Thanks for wandering around :)</footer>
	</div>
</dialog>

<style>
	@import url("https://fonts.googleapis.com/css2?family=Cinzel+Decorative:wght@400&family=Inter:ital,wght@0,300..500;1,300&display=swap");

	dialog {
		position: fixed;
		inset: 0;
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		margin: 0;
		border: 0;
		background: transparent;
		color: #f3f0eb;
		font-family: "Inter", sans-serif;
		font-size: 0.9375rem;
		line-height: 1.65;
		overflow: auto;
		overscroll-behavior: contain;
		scroll-padding: 5rem 0 2rem;
		pointer-events: auto;
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 72%);
		backdrop-filter: blur(4px);
	}

	.close {
		position: fixed;
		top: 1rem;
		right: 1rem;
		z-index: 1;
	}

	button {
		display: grid;
		place-items: center;
		width: 3rem;
		height: 3rem;
		border: 0;
		background: transparent;
		color: inherit;
		cursor: pointer;
	}

	button:hover {
		background: #ffffff10;
	}

	button:focus-visible {
		outline: 2px solid currentColor;
		outline-offset: 2px;
	}

	.credits-content {
		display: flex;
		flex-direction: column;
		gap: 3.5rem;
		width: calc(100% - 3rem);
		max-width: 45rem;
		margin: 0 auto;
		padding: 4.5rem 0 5rem;
	}

	header,
	.dedication,
	footer {
		text-align: center;
	}

	header {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
	}

	h1 {
		font-family: "Cinzel Decorative", Georgia, serif;
		font-size: clamp(1.75rem, 6vw, 3rem);
		font-weight: 400;
		line-height: 1.2;
		text-transform: uppercase;
	}

	header p {
		font-weight: 300;
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 1.75rem;
	}

	h2 {
		font-size: 1.5rem;
		font-weight: 400;
	}

	h3 {
		font-size: 1rem;
		font-weight: 500;
	}

	.thanks {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.thanks p {
		color: #d7d3cd;
	}

	.asset-group {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.asset-group h3 {
		color: #ccc8c2;
		font-size: 0.875rem;
	}

	ul {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		list-style: none;
	}

	.credits-note {
		color: #ccc8c2;
		font-size: 0.8125rem;
	}

	.dedication {
		display: grid;
		gap: 0.5rem;
	}

	footer {
		font-size: 1.25rem;
		font-weight: 300;
		font-style: italic;
	}

	@media (max-width: 52rem) {
		button {
			background: rgb(0 0 0 / 65%);
		}

		button:hover {
			background: rgb(0 0 0 / 85%);
		}
	}
</style>
