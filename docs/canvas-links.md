# Links in the canvas: where a click opens

The canvas behaves like a browser beside the chat: a tab has an address and its own ◀ ▶ history, and
a link click either moves the tab, opens a new canvas tab, or opens a new browser tab. One table decides it,
in `src/canvas/$script_canvas.js` (`canvasTarget` + `howOpen`, and `viewFormAddress` for forms); the server checks every target again
(`POST /canvas/:id`, `canvas.show` / `canvas.navigate` and the kinds' `prepare`).

## What an address opens as

| address | canvas kind |
|---|---|
| `/rpc/<fn>?<json>` | `view` (the `@view` function at that address) |
| `/files/absolute/…`, `/files/embed/…`, `/files/remote/<host>/…` | file → `view` of `files.page` |
| `http(s)://` another site | `url` (a frame; see below for sites that forbid framing) |
| any other Hyper page (`/settings`, `/tasks/…`, raw media) | none → new browser tab |
| `#…`, `mailto:`, `javascript:`, `download` links | left to the browser |

## How a click opens it

| where | click | result |
|---|---|---|
| inside a tab | plain click on a `/rpc` or Files address | **this tab** moves there, one history step (◀ returns) |
| inside a tab | `data-canvas-open="replace"` | this tab moves there **without** a history step |
| inside a tab | Cmd/Ctrl click, middle click, `data-canvas-open="tab"` | **new canvas tab** (or the open tab with the same address); the current tab stays |
| inside a tab | plain click on another site | new canvas tab (a site is not this tab's kind of address) |
| inside a tab | `target="_blank"`, `data-canvas-open="browser"`, a Hyper page without a kind | **new browser tab** |
| inside a tab | Shift/Alt click | the browser's own behaviour |
| in the chat | plain click on an address with a kind | new canvas tab, or switches to the tab already showing it; never touches another tab's history |
| in the chat | plain click on a Hyper page without a kind (`/settings`, another chat) | **new browser tab**; the chat stays |
| in the chat | plain click on a message of the same chat (`/agent/<id>#m-12`) | left to the browser: it scrolls to the message if that is loaded; no new tab |
| in the chat | modifier/middle click, `target="_blank"` | the browser's own behaviour |
| tab chrome | ↗ in the address bar | new browser tab |

A site that forbids framing (`X-Frame-Options`, CSP `frame-ancestors`) opens in a **new browser tab** instead
of a canvas tab with a notice, unless this browser has the Hyper canvas frames extension
(`<html data-hyper-frames>`): the page asks with `show.fallback = "browser"`, the server checks the headers and
answers `{ browser: url }` without opening a tab. To work in such a site together with the agent, the agent
opens `browser.live` (the shared Chrome).

## Forms inside a tab

A search box or a filter bar in a view is a plain GET form whose `action` is a view address:

```html
<form method="get" action="/rpc/skills.page">
  <input type="hidden" name="pack" value="local">
  <input type="search" name="q">
  <button>Filter</button>
</form>
```

Submitting it moves **this tab** to `/rpc/<fn>?<json>` with one history step, exactly like a plain click on a link
to that address (`canvas.js`, the `submit` listener next to the link handlers). Without it the browser would load
the `/rpc` page over the chat and the canvas.

How the address is built:

- It starts from the action's own params — `/rpc/fn?{"kind":"fact"}` or `/rpc/fn?kind=fact`, read the way
  `GET /rpc` reads them — and the form's fields go over them.
- A filled field sets its param; a **blank field removes it** (an emptied search box drops `q` instead of
  sending `q: ""`). The pressed button's `name=value` is a field; unchecked boxes and disabled or unnamed fields
  are not, as in any form.
- **Every value is a string.** `<input type="number" name="limit" value="5">` arrives as `limit: "5"`, a checked
  box as `"on"` (or its `value`), and a hidden `value="false"` as the string `"false"`, which is truthy. A view
  that takes a form reads such params as `number | string` and converts them (`Number(opts.limit)`); for a flag,
  leave the field out rather than sending `false`.
- A name used twice keeps its **last** value, as `GET /rpc?tag=a&tag=b` does: a form cannot send a list. A view
  that needs one takes a single field (`tags=a,b`) or builds links with `rpc.url`.

`data-canvas-open` on the form works as on a link: `replace` (no history step — a filter of one page), `tab`
(a new canvas tab, this one stays), `browser` (a new browser tab). A form in a tab that is not a view tab opens
the address as a new canvas tab.

Left to the browser or to their owner, never taken by the canvas:

| form | why |
|---|---|
| `method="post"` or `"dialog"`, or a button with `formmethod="post"` | it changes something; a view address only reads |
| `target="_blank"` (any target but `_self`), or a button's `formtarget` | it was sent to another window on purpose |
| `hx-get`, `hx-post`, `hx-put`, `hx-patch`, `hx-delete`, `hx-action`, `hx-boost` (and `data-hx-…`), `hx-popup` | htmx or the shell popup makes the request |
| a submit already cancelled (`event.preventDefault()`) by the view's own script | somebody handled it |
| an action that is not `/rpc/<fn>` on this origin (`/search`, another site) | not a view address; use a link or `target="_blank"` |

A button's `formaction` is honoured: it may send the same fields to another view.

## No history step

- A page changing only its own filter, sort or selection: a link with `data-canvas-open="replace"`, or a framed
  app (`rpc.frame`) posting `{ hyperCanvas: 1, type: "navigate", params, replace: true }`.
- `canvas.navigate({ itemId, url, replace: true })` from the agent.
- The agent showing the same address again (`canvas.show`) switches to that tab; it adds nothing.

## What the canvas cannot see

Inside a `url` tab the site follows its own links in its frame: another origin, so those steps are not in
the tab's history (the frame's own back/forward works through the browser). `browser.live` has Chrome's own
back/forward in its toolbar.

## For view authors

Write plain `<a href="/rpc/…">` links (`rpc.url` builds them) — no htmx attributes. Add
`data-canvas-open="replace"` for filters and tabs inside one page, `data-canvas-open="tab"` for "open beside",
`target="_blank"` for things that should leave Hyper. A search box is a plain `<form method="get"
action="/rpc/<fn>">` — see "Forms inside a tab": its values reach the view as strings.
