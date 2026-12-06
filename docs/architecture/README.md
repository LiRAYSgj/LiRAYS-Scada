# Interactive architecture map

A clickable, macro-to-micro map of LiRAYS-SCADA for developers: a system overview,
one diagram per major component, and deeper diagrams for the parts with the most
logic (real-time write path, namespace storage, plugin pipelines, frontend realtime,
widgets, and integrations UI). Every box explains what the component does and links
to its source files; every arrow label explains the relationship. **Reading paths**
walk through the diagrams in a sensible order for a specific kind of work.

## Open it

It is a static page with no build step and no dependencies:

- Open `docs/architecture/index.html` directly in a browser, or
- serve the folder, for example `python3 -m http.server -d docs/architecture 8000`
  and open <http://localhost:8000>.

Use the **Links** selector to open source files on GitHub (`main`) or as local
files relative to the page. Every state has its own URL (`#view=…&node=…`), so a
link to a specific box or reading-path step can be shared.

## Files

| File | Purpose |
| --- | --- |
| `content.js` | All content: views, nodes, arrows, file links and reading paths. |
| `app.js` | Renderer: SVG diagram, side panel, search, routing. No content. |
| `index.html`, `style.css` | Page shell and styles (light and dark). |

## Keeping it current

The content is written by hand from the code, so update `content.js` in the same
change when you move or rename a file listed there, add a major component, or change
a behavior that a box describes. Each view is an object with `nodes` (positioned on a
1200-wide canvas) and `edges`; a node with `drill: "<view id>"` opens that view.
`frontend/ARCHITECTURE.md` remains the detailed reference for the frontend.

To check that every linked path still exists, run from the repository root:

```sh
node -e 'global.window={};require("./docs/architecture/content.js");const fs=require("fs");for(const v of Object.values(window.ARCH.views))for(const n of v.nodes)for(const f of n.files||[])if(!fs.existsSync(f))console.log("missing",f)'
```
