# SE Design Engine

An offline mechanical design workbench for Space Engineers 1. Build and edit blocks, assemble subgrids, preview rotor motion, and import or export blueprints.

## Quick start

Install Node.js 22.12 or newer, then run

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. Expand **本机 Content 目录** in the left panel and enter the absolute path to your own Space Engineers Content directory. The local server reads models and textures on demand. Game files are excluded from this repository.

## Features

- Block placement with mount-point checks and orientation controls
- Multi-grid assemblies and rotor kinematic previews
- Blueprint import and export, project save and load
- Local MWM models and BC7 DDS textures, with a CPU fallback
- Pose and keyframe timeline

The interface is currently primarily Chinese. This is an alpha workbench. Complex animated models, full game shaders and skins, collision fidelity and game compatibility require further validation.

## Development

```sh
npm run build
npm run test:placement
node --experimental-strip-types scripts/smoke-rotor-roundtrip.mjs
```

For optional tests against your game installation, set SE_CONTENT_ROOT to the Content directory and run npm run test:native-assets and npm run test:placement. The vanilla placement check also accepts SE_MECHANICAL_SBC.

The generated example is in fixtures/rotor-pair-4block.

## License

Project code is available under the MIT license. Space Engineers and its assets belong to their respective owners. This independent project is not affiliated with Keen Software House. Third-party dependencies retain their respective licenses.
