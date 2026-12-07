## Project Configuration

- **Language**: TypeScript
- **Package Manager**: npm
- **Add-ons**: prettier, eslint, vitest, tailwindcss, mcp

---

## UI Content Guidelines

Keep the interface minimal: show each useful fact once, where it belongs, and leave
out everything else.

- No totals or counts by default: not in tab labels ("Inputs (5)"), headings
  ("Variables (811)"), filter boxes ("3 of 811") or summary lines. Show a number only
  when it is the information the user needs, such as table pagination or a collapsed
  field that shows nothing else.
- No titles or subtitles joined with separators ("·", "•", "|", "—"), such as
  "Simulator · running · 5 inputs". Names stay names: do not append qualifiers like
  "· displays" when a color, icon, position or eyebrow label already conveys them.
- No redundancy: if a color, icon, badge, status dot, column or header already says
  it, do not repeat it in text nearby (for example a "Running" label next to a green
  dot, or the type in an editor header when the table already shows it).
- Prefer one-line list rows: the main value on the left and, at most, one short
  secondary value on the right in muted text.
- No placeholder filler ("-", "N/A") where an empty cell says the same, and no
  captions or helper text restating what the UI already makes obvious. Empty states
  get one short line.
- Keep sections coherent: new screens reuse the layout, panels and controls of the
  existing ones.
- For UI redesigns or cleanups, show a mockup and get approval before changing code.
- When unsure whether something is redundant, leave it out and ask.

---

You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and SvelteKit documentation. Here's how to use the available tools effectively:

## Available MCP Tools:

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in their project.
