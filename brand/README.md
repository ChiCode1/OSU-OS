# Branding

OSU OS uses Oklahoma State University's brand colors, from the university's brand site (brand.okstate.edu):

| Color | Value | Where it is used |
| --- | --- | --- |
| OSU Orange | `#FE5C00` (Pantone 021) | Buttons, highlights, borders, the header underline (`--accent` in `src/template.html`) |
| Black | `#000000` | Header bar; text on orange buttons |

Orange text on a white background is hard to read, so text that needs to stand out in light mode uses a darker orange, `--accent-text: #B33F00`.

## Logos

**The official OSU web logo is included** (`brand/logo.svg`, downloaded from OSU's digital asset library), because this is a class project and not for distribution. If the project is ever shared more widely, note that OSU's trademark policy (Policy 1-0203, Collegiate Licensing and Trademark Usage) and its brand site say that using the university's marks on a website needs permission from the **Office of Trademarks and Licensing**. Pistol Pete always needs their approval. The brand guide lists their contact as licensing@okstate.edu.

Once you have written approval:

1. Save the approved logo file as `brand/logo.svg` (preferred) or `brand/logo.png`. Use the version they approve for a dark background, because the header is black.
2. Run `npm run build`. The logo is embedded next to the "OSU OS" name in the header automatically.

Keep the footer line saying this is a student project and not an official university publication, unless the university tells you otherwise.
