# SE Design Engine · SEDE 0.2 Stable

[Windows x64 download](https://github.com/dannychen301/SE-efficient-designing/releases/download/v0.2.0/SEDE-0.2-Stable-win-x64.zip) · [中文指南](README.zh-CN.md) · [Sample project](examples/kestrel-k27/Kestrel-K27.sede.json) · [Release notes](https://github.com/dannychen301/SE-efficient-designing/releases/tag/v0.2.0)

Design a ship, check a mechanism and export a **Space Engineers 1** blueprint without launching the game. SEDE runs locally. Switch between **English** and **中文** in the top bar.

## From AI concept art to a 713-block interceptor

**An AI agent built the Kestrel K-27 through SEDE’s MCP tools using an AI-generated concept sheet as its reference. It chose the blocks and specified the position, orientation and color of all 713 pieces.**

| AI-generated concept sheet | AI-built model via MCP · SEDE viewport capture |
| --- | --- |
| ![AI-generated concept sheet](docs/media/concept.png) | ![AI-built model via MCP · SEDE viewport capture](examples/kestrel-k27/rearIso.jpg) |

Look at the orange wing chevrons. The agent used stepped color patterns to fit the half-meter grid and shifted the wing roots back to clear the braking thrusters. After a placement preview, it committed the entire ship in one batch, checked connections, thrust and collisions, then exported an editable SEDE project and a game blueprint.

[Explore the MCP build script](scripts/test-kestrel.mjs) · [Kestrel-K27.sede.json](examples/kestrel-k27/Kestrel-K27.sede.json) · [bp.sbc](examples/kestrel-k27/bp.sbc)

![Kestrel K-27 in the assembly workspace with a grid tree, 3D viewport and timeline](docs/media/workspace.png)

## Open your first design

1. Extract the entire Windows ZIP into a writable folder. Run **SEDE 0.2 Stable.exe** with Edge or Chrome and WebGL 2 available. The ZIP includes Node.js. The local server uses `127.0.0.1:5282`.
2. Click **English**. Expand **Local Content folder** at bottom left, enter the full path to your own `SpaceEngineers\Content` folder and click **Connect and rescan**. You can start without game files. The full catalog, original models and textures require a local installation.
3. Click **Open** and choose `examples/kestrel-k27/Kestrel-K27.sede.json`. Orbit with the middle mouse button, hold Shift to pan and double-click the middle button to fit. Press **F1** for the searchable guide.
4. **Save** downloads an editable project with poses and keyframes. **Import blueprint** reads a game blueprint. **Export .sbc** writes a blueprint at the current pose. Keep a separate project copy before testing in a creative world.

## From a block to an assembly

![Block library showing categories, variants and toolbar slots](docs/media/library.png)

Press **G** to find a block. Double-click to build, then aim at a highlighted mount. Press **R** to rotate, **Shift+R** to change contact face and **M** to set mirror planes. **N** toggles mirrored edits. Use sections to reach interior cells without dismantling the hull.

Organize selections into components, save reusable parts and make linear, rectangular or circular arrays. The assembly tree groups design elements independently of physical grids. A rotor head can stay on its own subgrid while belonging to a larger module.

## Preview motion and inspect settings

![Terminal search and controls for the K-27](docs/media/terminal.png)

Open **K** to find functional blocks and edit supported fields. Enable a joint for animation, adjust its angle or travel, then save two keyframes at different times and press **Play**. Try the [four-block rotor fixture](fixtures/rotor-pair-4block/rotor-pair-4block.sede.json) from the source tree. A conflicting closed loop returns to its reference pose and blocks export of that pose.

## Read the warnings

![Vacuum ion propulsion analysis for the K-27](docs/media/flight.png)

The included **Kestrel K-27** has 713 blocks and 30 ion thrusters. Open **Flight** to estimate six-axis thrust and braking distance in vacuum. Recalculate after edits. The report assumes sufficient power for thrust and counts ion propulsion on the reference grid.

A face warning describes one contact. The K-27 has 50 incompatible face pairs with other attachment paths. Collision hulls can be estimated. Verify joint behavior, power, conveyors and flight in game. [See the sample measurements](examples/kestrel-k27/README.md).

## Run from source

Use Node.js 24 and npm. Open the loopback URL printed by Vite.

```sh
npm ci
npm run dev
```

```sh
npm run build
npm run test:pose
npm run test:placement
npm run test:collision
npm run test:native-assets
```

Set `SE_CONTENT_ROOT` for tests using installed game assets. On Windows x64 with Node.js 24 and .NET Framework's C# compiler, `npm run portable` builds a ZIP and SHA-256 file under `backups/`.

**Optional MCP access** allows a trusted local client to read and change the open design. Enable MCP in the status bar. For the portable edition, use the absolute path to `runtime/node.exe` as the command and `runtime/mcp.mjs` as its absolute argument. Keep the browser profile under `data/` private.

## License

[MIT](LICENSE) covers SEDE code. [Third-party notices](THIRD_PARTY_NOTICES.md) cover dependencies. Game files are loaded from your installation. Space Engineers belongs to its respective owners. SEDE is an independent project unaffiliated with Keen Software House.
