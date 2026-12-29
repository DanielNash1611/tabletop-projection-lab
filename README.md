# Tabletop Projection Lab

A collection of browser experiments for mapping light onto physical surfaces and making everyday objects interactive. All you need for the first experiment is a laptop. Add a projector and webcam to bring it to the table.

## Experiment 01 · Railbeam

Project a railway onto a tabletop. Trace paths, send trains between pairs of colored pieces, and watch a family of ducks weave through the traffic.

**Try it on a laptop first.** Download and extract the project. From the directory containing `index.html`, run the following command.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [localhost on port 8000](http://127.0.0.1:8000/) in a desktop browser such as Chrome. Choose **Crash demo** for five trains on Lantern Island. Press **Q** to bring out the ducks, then **C** to switch between collisions and signals. This demo needs no camera or projector. The introduction and collisions include brief flashes and sounds.

## Set up a table

1. Extend your desktop to the projector. Move the browser window onto that display. A light, matte surface works best.
2. Choose **Align corners**. Starting at the top left, position the four markers clockwise. Use **1–4** to select a corner and the arrow keys to fine-tune it. Press **Enter** to save.
3. For custom animation, remove any sample routes you don't want. Choose **Trace on board**, click along a path and press **Enter**. **Project trains** runs the saved routes.
4. For live tracking, point a stationary camera at all four corners. Choose **Follow pieces**, grant camera access, then **Start tracking**. Keep hands clear while the projector flashes four dots. If calibration fails, choose **Pick camera corners** in the camera dialog.
5. Press **G** to see the network. Put two pieces of the same color near different stations, then lift your hand. Try yellow, blue, green, red or black. Press **D** to inspect detections. With all tokens removed, **E** samples the empty surface.

**The two modes use different paths.** Freehand routes control Project trains. Live tracking and the crash demo use the fictional Lantern Island network in `island.js`. Tracing a route does not add it to that network. Tracking uses color and shape heuristics. Lighting, glare, toy shape and camera angle can affect detection. Use **Q** if your toy duck is not recognized.

## Shortcuts

| Key | Action during projection |
| --- | --- |
| Space / Esc | Pause or resume / leave fullscreen |
| I / V | Replay or skip the intro / switch train view |
| G | Toggle guides |
| A / comma / period | Toggle audio / lower or raise volume |
| M / [ / ] | Toggle map lighting / lower or raise board light |
| O / S / L | Toggle water, ships or station lights |
| C / Q | Toggle collisions or ducks in tracking and crash demo |
| H / R | Toggle marker highlights or rescan during live tracking |

## Privacy

The app has no backend, external dependencies or analytics. It requests video only when you select a camera feature. Alignment releases the camera after capture. Live tracking keeps it on until you exit. Frames and sampled colors stay in memory. The browser stores routes, corner coordinates, lighting and sound preferences locally. **Save** exports a JSON setup with route names, paths, corners and train settings. Review it before sharing. Keep camera captures, private maps and local exports out of commits.

## Working on the project

- `island.js` defines the stations, connections, demo journeys and shoreline. Station coordinates range from 0 to 1. The simulation plane is 1000 by 660 units.
- `railbeam.js` handles perspective mapping, route editing, dispatch, tracking and canvas rendering.
- `sound.js` synthesizes the effects with Web Audio. The overhead train art in `assets/train.png` was generated with ChatGPT.
- Run `node test/smoke.mjs` with Node 20 or newer. It exercises the simulation with stubbed screen and camera interfaces. Real projector alignment and detection still need a hardware test.
