# The lookout archive

These notes document the previous design. The landing page now uses the Mac app mark and cobalt SVG contours.

The sunset and night illustrations are original outputs of the built-in ImageGen tool. They share a horizon so switching scenes can leave the live demo untouched. [Screenery’s Mesa Land Co](https://screeneryui.com/t/desertplot/) informed the time-of-day interaction. [Valbrise](https://screeneryui.com/t/alpine/) was another reference for using a mountain skyline to frame a large heading. The website uses its own HTML, CSS, controls and illustrations.

The following assets live in [site/assets](site/assets/).

- [lookout.webp](site/assets/lookout.webp) and [lookout-small.webp](site/assets/lookout-small.webp) are the sunset scene, encoded at 1774 × 887 and 800 × 400.
- [starlight.webp](site/assets/starlight.webp) and [starlight-small.webp](site/assets/starlight-small.webp) show the same view at night, encoded at 1774 × 887 and 960 × 480.
- [woodland.svg](site/assets/woodland.svg) contains the pixel trees, sky controls and article icons. [hazel.svg](site/assets/hazel.svg) is the pixel squirrel. These are local vector drawings.
- [The four woodland experts](site/assets/crew/) are drawn on a 31 × 31 grid. Edit their pixel patterns in [characters.cjs](characters.cjs) and run `node website/characters.cjs` to regenerate the SVGs.
- [lookout-preview.jpg](site/assets/lookout-preview.jpg) is a 1200 × 630 browser capture of the homepage. Each post and comparison has a separate JPEG named for its slug, showing its headline over the sunset illustration.
- [Fraunces](site/assets/fraunces-license.txt) uses a single Latin instance at optical size 66, weight 530 from Fontsource Variable 5.2.9. DM Sans remains the text face.

## Sunset prompt

> Create one breathtaking wide 2:1 panoramic PIXEL ART landscape as a full bleed background. Absolute auteur-quality romantic retro 16-bit adventure pixel art, like a master pixel artist's indie-game title-screen wallpaper. Crisp visible deliberate pixel steps, small clusters, clear and nuanced yet controlled color palette, hand-drawn with love. No typography, no text, no words, no frame, no logo, no user interface. The entire image is only landscape.
>
> Sunset in a vast forest of spruces under a great luminous peach and apricot sky. At the RIGHT SIDE of the image on the edge of a rocky ridge, the main focal point is an iconic rustic little red-roofed national park fire lookout cabin with glowing yellow windows atop a tall narrow timber lattice tower with visible long diagonal wooden stairs and railings, one antenna and a little red flag blowing. Place the lookout at x=85% of total width, with its bright roof at y=37% down from the top and its feet at 76% down. It should be big enough to see its glass cabin, balcony and structure clearly. Surrounding spruce trees at different heights to either side. At the LEFT at x=17% and y=55%, one brilliant pale butter yellow round setting sun disk, a few slender streaks of light cloud crossing the sun, glowing above layers of softly silhouetted far mountain ranges. A few tiny separate dark pixel birds in the sky on the left. Layer upon layer of receding mauve, lilac, hazy rose and coral mountains with sunlit orange rim light, deepening to very dark deep indigo purple shadows in the nearest spruce forest on both edges in the foreground. Below, a tiny glimmer of winding golden river in the distance down in the valley. Dense dark spruces silhouetted across the bottom edge. Magical cinematic depth.
>
> EXTREMELY IMPORTANT COMPOSITION: Top 60 percent of the image must be spacious, very light open sky, fading from soft clear pastel lavender at the very top through soft flamingo pink to luminous warm pale apricot and butter-yellow at the horizon. Decorate sky EDGES with a few beautiful wispy stepped peach and pink pixel-art clouds. Leave upper CENTRE broad, simple, clean and empty of detail, smooth clear pale pastel peach negative space where large dark text will be overlaid later. Mountain horizon dips low to y=72% in center. Balanced and serene, no people, no artifacts, no black bands.

## Night prompt

The sunset output was the reference for this edit.

> Create the exact same 2:1 pixel art landscape at NIGHT, as a matching night-mode wallpaper. Keep exactly the same composition and crisp detailed pixel aesthetic and positions, change only the lighting, sky, and palette. Deep dark midnight indigo night sky filled with scattered charming pixel stars, a few bigger four-point sparkle stars, subtle wisp of blue Milky Way at FAR LEFT, near the horizon a very subtle violet glow. Instead of the sun, show a slender creamy pale crescent moon a little higher in the sky in its place on the left. Remove birds. Cool layers of silhouetted pine forest mountains catching a little blue moonlight, cozy golden glowing windows of the tower that casts a little warm lantern light onto the wood. Deep rich ultramarine, amethyst, inky blue blacks, keep the central sky area dark enough and open for white text to go on top later. No lettering, no UI, no frame.

## Earlier northern lights artwork

The built-in image generation tool created the artwork for `website/site/assets/aurora.webp` (1774 × 887, quality 88) and `website/site/assets/aurora-small.webp` (960 × 480, quality 84). Both are WebP encodes of the same output. The text, icons, award and demo are separate HTML and SVG elements.

### Earlier prompt

Wide 2:1 digital landscape painting, full bleed cinematic alpine night wallpaper. Entire image is scenery, no lettering, no UI, no people. A still, magical starry night in the Canadian Rockies. Sweeping luminous soft mint to jade turquoise curtains of aurora curve up from behind the mountains along the far left and right edges of the sky. A scattering of tiny sharp stars. Very deep midnight blue dark navy open sky in the top half in the CENTER, with generous calm empty negative space in the central 60% of the top half for typography to be added later. Beautiful striking rugged snowy mountain peaks with crisp moonlit blue edges rise halfway up the picture on BOTH SIDES. Dark layered pine forest slopes and silhouetted individual spruces frame the foreground at both edges. On the far left at x=9% y=62% a tiny isolated mountain cabin with glowing warm amber windows, nestled among fir trees. Valley lake low in center with subtle rippled reflections. Atmospheric perspective, sense of quiet and grandeur. Premium polished illustrated park poster meets painterly cinematic environment concept art, fine grain, clean shapes, intricate details, rich deep ink shadows, azure, teal and soft emerald light. No pink. No moon, no sun, no logos, no frame, no text, no graphics or interface.
