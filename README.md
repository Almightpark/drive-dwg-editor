# Drive DWG Editor

A browser-only DWG/DXF viewer and editor with a Korean UI. It can be opened from Google Drive's "Open with" menu. There is no backend: files are read and written in the browser.

- DWG reading: LibreDWG compiled to WebAssembly (`@mlightcad/libredwg-web`). It only loads when you open a DWG file.
- DXF reading: a small parser in this repo (`src/dxfParse.ts`).
- Saving: writes ASCII DXF R2000 (AC1015). You can download it, or save it to Drive as a **new copy** in the same folder. DWG writing is not available in the browser engine, so the original file is never overwritten.

## Build and run

```bash
npm install
npm run build      # outputs the static site to dist/
npx serve dist     # or any static web server; opening index.html from disk will not work
```

`npm test` runs the unit tests: DXF round-trip, a LibreDWG cross-check, the Drive `state` parser and hit testing.

Other scripts: `npm run sample` regenerates `samples/sample.dxf`, and `npm run icons` regenerates `public/icons/*.png`.

## Google Drive setup

See **[SETUP.md](SETUP.md)** (in Korean). It covers the Cloud project, OAuth, Drive UI integration and GitHub Pages deployment. The only value you need to edit is the client ID in `src/config.ts`.

## Supported entities

LINE, LWPOLYLINE/POLYLINE (with bulges), CIRCLE, ARC, ELLIPSE, SPLINE (NURBS evaluated), POINT, TEXT, MTEXT (formatting stripped), INSERT (nested blocks with transforms), DIMENSION (drawn through its block), ATTRIB (as text) and HATCH (boundary outline only). Colors can be ACI, BYLAYER, BYBLOCK or true color. Only model space is shown.

Known limits:
- Paper space, polyface/mesh polylines, linetypes/lineweights, hatch fill patterns and MTEXT word-wrap are not drawn.
- Paper-space content is not kept in saved DXF copies.
- Hatches are saved with their pattern name but without pattern definition lines.

## License

This app bundles LibreDWG (GPL-3.0), so the app as a whole is GPL-3.0-or-later.
