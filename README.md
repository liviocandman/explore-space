# Explore Space

Explore the Solar System in 3D. See how planets and moons move over time using SPICE ephemerides, inspect a body's properties, and ask the Virtual Astronomer about what you see.

## Run locally

Use npm and Node.js 20.19+ on the 20.x line used by CI. Follow the [API quick start](sse3d-api/README.md#quick-start) to start the Python 3.12 backend on port 8000.

```sh
git clone https://github.com/liviocandman/SSE3D.git
cd SSE3D
npm ci
npm run assets:prepare
npm run dev
```

The local frontend uses `http://localhost:8000` by default. Set `PYTHON_API_URL` in `.env.local` to override it. To test sign-in, configure `AUTH_SECRET` and the Google or GitHub OAuth credentials (`AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`, `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET`). Set the same `BFF_JWT_SECRET` in the frontend and the API for authenticated requests.

## Explore

Open [http://localhost:3000](http://localhost:3000) and enter the simulator at `/explore`. Click a body to inspect it and double-click to focus when trajectory coverage is available. Use the time controls to play, pause, step or jump to a date. A degraded-data notice flags when displayed positions may be approximate.

## Checks

```sh
npm run lint
npx tsc --noEmit
npm test
npm run assets:test
npm run assets:verify
```

## Documentation and credits

- [API setup, endpoints and deployment](sse3d-api/README.md)
- [Texture lock](assets/textures.lock.json) and [asset provenance](assets/provenance.json). Texture files come from a pinned GitHub Release, and `npm run build` runs the installer before building.
