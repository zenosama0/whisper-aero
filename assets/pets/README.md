# Streak Pet Pixel Art Assets

By default, Whisper renders built-in 16x16 pixel-grid SVG placeholders (`mode: 'placeholder'`) in `js/pet-sprites.js`.

## Option A: Drop in per-action images (`mode: 'frames'`)
Place your pixel art PNG, GIF, or WebP files at:
- `assets/pets/<pet_id>/idle.png`
- `assets/pets/<pet_id>/eat.png`
- `assets/pets/<pet_id>/shower.png`
- `assets/pets/<pet_id>/sleep.png`
- `assets/pets/<pet_id>/happy.png`

Where `<pet_id>` is one of: `ember_sprite`, `moss_cat`, `cloud_bun`, `tide_axolotl`, `star_owl`.
Then in `js/pet-sprites.js`, change that pet's `sprite.mode` from `'placeholder'` to `'frames'`.

## Option B: Drop in a sprite sheet (`mode: 'spritesheet'`)
Place `assets/pets/<pet_id>/sheet.png` with rows matching `animations`:
- Row 0: `idle`
- Row 1: `eat`
- Row 2: `shower`
- Row 3: `sleep`
- Row 4: `happy`

Then set `sprite.mode = 'spritesheet'` and adjust `frameWidth`, `frameHeight`, and each row's `frames` / `fps` in `js/pet-sprites.js`.
