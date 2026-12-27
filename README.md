# Tubewright

Turn a STEP file into bend sheets, notch templates and a cut list for round tube, or into a list of U-bends to buy and how to cut them.

**Use it now: [tubewright.jordanhackworth.workers.dev](https://tubewright.jordanhackworth.workers.dev)**

Draw a roll cage, chassis or frame in any CAD program, export it as STEP, and open it in Tubewright. It finds the tubes, works out how each one meets its neighbours, checks every bend against your bender and dies, and gives you what you need at the saw, the bender and the notcher.

It runs entirely in the browser. Files are read on your computer and never uploaded.

> **Make a test piece first.** This is new software, and a cage or chassis is a safety item. Check the numbers against your own tooling before you cut good tube.

![A roll cage in Tubewright, with one tube selected](docs/screenshot.png)

## What it does

**Reads the model**
- Finds round tubes in parts, assemblies and frames fused into one solid. Everything else is shown as an outline.
- Handles tubes that CAD exported as spline surfaces, which CATIA does with bent tube.
- Accepts solid bars, as people often draw them. You fill in the wall.
- Opens a newer export of the same file without losing your choices, as long as the tube names match.

**Checks the bends**
- Has the makers' die lists for the JD2 Model 3, 32 and 4, the Rogue Fabrication M600, M601, M605 and M625, and the Pro-Tools 105 (180° round tube dies). Pick your bender and tick the dies you own.
- Keeps a rack of benders and dies: tube size, centerline radius (CLR), largest angle, wall limits, clamp length, tail length, mark offset, stretch and springback.
- Only calls a tube bendable if you own a die with the tube size and centerline radius it was drawn at. Otherwise it says which radius was drawn and which you have.
- Takes tubes with more than one radius. Each bend gets its own die, with that die's marks and clamp length, and the sheet shows when to change dies.
- Says why a tube cannot be bent: no die, too much angle, too little straight between bends, a wall the die is not rated for, or a radius that does not fit.
- Adds extra length when an end is too short to clamp, and tells you to trim it after bending.
- Works out stretch and springback from one test bend.

**Fits the ends**
- Picks which tube runs through and which is notched at each joint. You can change any end to a notch, a miter or a square cut, and choose the tubes it fits to.
- Where several tubes land on one spot, puts them in order and lets you change it. The joint can be pulled apart on screen to see each notch.
- Notches to several tubes at once, to bends, off center, and with a weld gap.
- Needs no notches in CAD. Draw plain tubes that run into each other and it works the notches out. If the model already has notches, you can keep them or have them worked out again.
- Works out the cut for a square-to-the-wall process (plasma, laser, grinder) or for a hole saw.

**Makes headers from bought bends**
- For exhaust headers and anything else welded up from ready-made mandrel bends. Switch the job to **Weld from bought bends**.
- Breaks each tube into pieces and works out how few U-bends they all come from, with room for the saw and for dressing the cuts.
- Shows how to cut each bend: angle, distance along the outside and inside, and how much leg to keep. The picture also prints at true size to lay the bend on.
- Gives a weld-up sheet for each tube, with how far to turn every piece from the one before.
- Keeps straights on the bends to save welds, or cuts them from straight tube to save bends, and shows what each choice costs.
- Only uses bends on your list, with the tube size and centerline radius that was drawn. The list starts with common 16 gauge U-bends, and takes J-bends, 90s and 45s.
- Compares tube lengths, for equal-length primaries.

![A header in Tubewright, broken down into pieces of U-bend](docs/header.png)

**Gives you**
- A PDF with a cut list, a sheet per part, and true-size wrap templates to tape round the tube
- A DXF of each whole tube laid flat, for a rotary-axis cutter, with cut paths, bend marks and bend directions on separate layers
- A DXF of each wrap template
- Hole-saw angle, offset and position for joints a hole saw can make
- Stock lengths to buy, with the pieces nested on to them
- Repeated and mirror-image parts picked out
- CSV of all the numbers

## Run it

Needs Node 22 or newer.

```sh
npm install
npm run dev
```

`npm run build` puts a static site in `dist/`, which any web server can host. Or run the image, which is built from every push to `main` for Intel/AMD and ARM:

```sh
docker run -d --name tubewright --restart unless-stopped -p 8080:8080 ghcr.io/hackworth/tubewright:latest
```

Then open http://localhost:8080. There is nothing to store on the server: projects are kept in your browser.

To build it yourself, run `docker build -t tubewright .`

Pushes to `main` also publish the site to Cloudflare Workers, set up in `wrangler.jsonc`. To host your own copy there, run `npm run build` and then `npx wrangler deploy`.

## How to read the numbers

- **Lengths** are rounded to what a tape can show: 1/16 inch, or 1 mm. Settings has decimal inches. Templates, DXF files and the math behind them are not rounded.
- **End A and end B** are marked in the 3D view and on every sheet. Each sheet says which end to measure from.
- **Marks** are where each bend starts, plus your die's mark offset. Each sheet says what to line them up with. For a Rogue Fabrication die that is the front face of the clamp block.
- **Turns** are clockwise or counter-clockwise looking down the tube from the end you measure from.
- **The reference line** is 0° for everything. On a bent tube it runs along the inside of the first bend from end A. On a straight tube it is on the long side of the first notch. Scribe it before you bend, because both notches are clocked from it.
- **The long point** is the longest part of a notched end. Cut lengths are from long point to long point.
- **Templates** go on with the print facing out. Both side edges are the reference line.

## Limits

- For welded tubes, draw each one as a single body from flange to collector. Tubes drawn as separate segments are cut correctly, but nothing says how to turn one against the next.
- The starting list of U-bends is what [JMD Tubes](https://www.jmdtubes.com) had on December 26, 2026. It gives their legs as about 6 inches, and other sellers' can be shorter, so measure before you count on a long one.
- Round tube only. Square and rectangular tube are not recognised.
- It does not check whether a part-bent tube will hit the bender or the floor.
- Tube sizes, radii, angles and wall limits in the die lists come from the makers. Rogue Fabrication also publishes its bend offsets, which set the marks and clamp lengths. JD2 and Pro-Tools do not, so theirs are estimates, as are all tail lengths and the starter dies. Every die is marked "Not tested" until you make a test bend.
- Wall limits are for mild steel without a mandrel.
- For a die with no wall limits, the thin-wall warning is a rule of thumb, taken from the no-mandrel limits [Rogue Fabrication](https://www.roguefab.com/bender-configurator/) publishes for 1.75 inch steel tube.
- A bend drawn as a freeform curve is replaced by round ones, and the sheet says how far they stray from the drawing.

## How it works

| Folder | What is in it |
| --- | --- |
| `src/core/step` | STEP reader: text, geometry, splines and assembly structure |
| `src/core/recognize.ts` | Faces to tubes |
| `src/core/path.ts` | Centerlines as straights and bends |
| `src/core/joints.ts`, `cope.ts` | Which ends meet, and the shape of each cut |
| `src/core/bending.ts`, `tooling.ts` | Bend plans, checks and dies |
| `src/core/weld.ts` | Cutting tubes into pieces and fitting them on to bought bends |
| `src/core/library.ts`, `library.json` | Makers' die lists, and where each number came from |
| `src/core/project.ts` | Turns the model and your choices into finished parts |
| `src/out` | Sheets, PDF, SVG, DXF, CSV and ZIP |
| `src/ui` | The app |

`src/core` and `src/out` do not touch the page, so they also run in Node.

There is no CAD kernel. Tubes are cylinders and tori, and a STEP file states those exactly, so a small reader is enough and the app stays light. The tests do use a kernel: `scripts/make-fixtures.mjs` builds models with OpenCascade, and points sampled along the notches it cuts have to be within 0.002 mm of the ones worked out here.

```sh
npm test
```

## License

[MIT](LICENSE). The bundled Barlow typeface is under the [SIL Open Font License](https://openfontlicense.org).
