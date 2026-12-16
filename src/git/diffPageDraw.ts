type DiffFileEntry = types.git.DiffPageModel["files"][number];
type DiffLine = DiffFileEntry["lines"][number];

/**
 * Pure renderer for the Git diff accordion page.
 *
 * Places precomputed diff files, stats, and highlighted lines into native
 * `<details>`/`<summary>` elements without touching git, DB, or state.
 */
export default function (
    _ctx: Context,
    _session: Session | null,
    opts: types.git.DiffPageModel,
): string {
    const esc = (s: string) => Bun.escapeHTML(s);

    const style = `<style>
  .gd-wrap {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    max-width: 1040px;
    margin: 0 auto;
    padding: 16px 12px 36px;
    color: #1f2328;
    line-height: 1.45;
  }
  .gd-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding-bottom: 14px;
    margin-bottom: 16px;
    border-bottom: 1px solid #d0d7de;
  }
  .gd-title {
    margin: 0;
    font-size: 18px;
    font-weight: 650;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .gd-branch {
    font-size: 12px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    background: #ddf4ff;
    color: #0969da;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .gd-dir {
    font-size: 12px;
    color: #57606a;
    margin-top: 3px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .gd-stats {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    font-weight: 600;
  }
  .gd-wrap-toggle,
  .gd-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border: 1px solid #d0d7de;
    border-radius: 6px;
    background: #ffffff;
    color: #24292f;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    user-select: none;
    font-family: inherit;
    line-height: 1.3;
  }
  .gd-wrap-toggle:hover,
  .gd-btn:hover {
    background: #f6f8fa;
  }
  .gd-wrap-toggle input {
    margin: 0;
    cursor: pointer;
  }
  .gd-wrap:has(.gd-wrap-toggle input:not(:checked)) .gd-diff {
    overflow-x: auto;
  }
  .gd-wrap:has(.gd-wrap-toggle input:not(:checked)) .gd-code {
    white-space: pre;
    overflow-wrap: normal;
    word-break: normal;
  }
  .gd-plus { color: #1a7f37; }
  .gd-minus { color: #cf222e; }
  .gd-empty {
    padding: 28px 20px;
    text-align: center;
    border: 1px dashed #d0d7de;
    border-radius: 10px;
    color: #57606a;
    background: #f6f8fa;
  }
  .gd-err {
    padding: 14px 16px;
    border-radius: 8px;
    background: #ffebe9;
    border: 1px solid #ff8182;
    color: #cf222e;
    font-size: 13.5px;
  }
  .gd-list {
    display: flex;
    flex-direction: column;
    gap: 0;
    border-top: 1px solid #e6ebf1;
  }
  .gd-file {
    border: none;
    border-bottom: 1px solid #e6ebf1;
    border-radius: 0;
    background: #ffffff;
    overflow: hidden;
  }
  .gd-file > summary {
    list-style: none;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 6px;
    background: #ffffff;
    user-select: none;
    font-size: 13px;
  }
  .gd-file > summary:hover {
    background: #fafbfc;
  }
  .gd-file > summary::-webkit-details-marker { display: none; }
  .gd-file[open] > summary {
    border-bottom: 1px solid #f0f3f6;
  }
  .gd-file-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .gd-chev {
    color: #8c959f;
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    transition: transform 0.14s ease;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .gd-file[open] .gd-chev { transform: rotate(90deg); }
  .gd-path {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 600;
    color: #1f2328;
    word-break: break-all;
  }
  .gd-badge {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 7px;
    border-radius: 999px;
    text-transform: uppercase;
    letter-spacing: 0.02em;
    flex-shrink: 0;
  }
  .gd-b-staged { background: #dafbe1; color: #116329; }
  .gd-b-unstaged { background: #fff8c5; color: #9a6700; }
  .gd-b-untracked { background: #eaeef2; color: #57606a; }
  .gd-b-ref { background: #ddf4ff; color: #0969da; }
  .gd-file-right {
    display: flex;
    align-items: center;
    gap: 8px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    font-weight: 600;
    flex-shrink: 0;
  }
  .gd-viewed {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border: 1px solid #d0d7de;
    border-radius: 6px;
    background: #ffffff;
    color: #57606a;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    user-select: none;
  }
  .gd-viewed:hover {
    background: #f6f8fa;
  }
  .gd-viewed input {
    margin: 0;
    cursor: pointer;
  }
  .gd-file:has(.gd-viewed input:checked) > summary {
    opacity: 0.62;
  }
  .gd-file:has(.gd-viewed input:checked) .gd-viewed {
    background: #dafbe1;
    border-color: #82e596;
    color: #116329;
  }
  .gd-viewed-count {
    font-size: 12px;
    font-weight: 500;
    color: #57606a;
  }
  .gd-diff {
    margin: 0;
    padding: 6px 0;
    overflow-x: hidden;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    line-height: 1.45;
    background: #ffffff;
  }
  .gd-line {
    display: flex;
    align-items: flex-start;
    padding: 0 10px 0 4px;
    min-height: 20px;
  }
  .gd-gutter {
    display: inline-flex;
    align-items: center;
    width: 38px;
    flex-shrink: 0;
    user-select: none;
    color: #8c959f;
    font-size: 11px;
    padding-right: 6px;
  }
  .gd-lnum {
    width: 100%;
    text-align: right;
    display: inline-block;
    transition: opacity 0.1s ease;
  }
  .gd-cmt-btn {
    position: relative;
    border: none;
    background: transparent;
    padding: 1px 2px;
    margin: 0;
    width: 100%;
    cursor: pointer;
    color: #8c959f;
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    border-radius: 4px;
    line-height: 1;
    font-family: inherit;
    font-size: inherit;
  }
  .gd-cmt-btn svg {
    position: absolute;
    right: 2px;
    opacity: 0;
    transition: opacity 0.1s ease;
  }
  .gd-line:hover .gd-cmt-btn,
  .gd-cmt-btn:focus-visible {
    color: #0969da;
    background: rgba(9, 105, 218, 0.08);
  }
  .gd-line:hover .gd-cmt-btn .gd-lnum,
  .gd-cmt-btn:focus-visible .gd-lnum {
    opacity: 0;
  }
  .gd-line:hover .gd-cmt-btn svg,
  .gd-cmt-btn:focus-visible svg {
    opacity: 1;
  }
  .gd-code {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
    flex: 1;
    min-width: 0;
  }
  .gd-code span[style] {
    color: var(--shiki-light);
  }
  .gd-sign {
    display: inline-block;
    width: 1.05em;
    opacity: 0.7;
    user-select: none;
  }
  .gd-note {
    margin: 4px 12px 6px 42px;
    padding: 7px 11px;
    border-left: 3px solid #0969da;
    border-radius: 6px;
    background: #f4f8ff;
    color: #1f2328;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 12.5px;
    line-height: 1.4;
    white-space: pre-wrap;
  }
  .gd-note-author {
    font-weight: 650;
    color: #0550ae;
    margin-right: 6px;
  }
  .gd-l-add { background: #e6ffec; color: #116329; }
  .gd-l-del { background: #ffebe9; color: #82071e; }
  .gd-l-hunk { background: #ddf4ff; color: #0550ae; padding-top: 3px; padding-bottom: 3px; font-weight: 600; }
  .gd-l-meta { color: #57606a; font-style: italic; }
  .gd-l-ctx { color: #24292f; }
</style>`;

    const wrapChecked = opts.wrap !== false ? " checked" : "";
    const viewedCount = opts.files.filter((f) => f.viewed).length;
    const allOpen = opts.files.length > 0 && opts.files.every((f) => f.openByDefault);
    const toggleAllBtn = opts.files.length
        ? `<button type="button" class="gd-btn" onclick="const list=this.closest('.gd-wrap')?.querySelectorAll('.gd-file')??[];const open=[...list].some(d=>!d.open);list.forEach(d=>d.open=open);this.textContent=open?'Collapse all':'Expand all'">${allOpen ? "Collapse all" : "Expand all"}</button>`
        : "";

    const header = `
  <div class="gd-head">
    <div>
      <div class="gd-title">
        <span>${esc(opts.title || "Git Diff")}</span>
        ${opts.branch ? `<span class="gd-branch">${esc(opts.branch)}</span>` : ""}
      </div>
      <div class="gd-dir">${esc(opts.dir)}${opts.subtitle ? ` · ${esc(opts.subtitle)}` : ""}</div>
    </div>
    <div class="gd-stats">
      ${toggleAllBtn}
      <label class="gd-wrap-toggle" title="Перенос длинных строк"><input type="checkbox"${wrapChecked}><span>Wrap</span></label>
      ${opts.files.length ? `<span class="gd-viewed-count">${viewedCount}/${opts.files.length} viewed</span>` : ""}
      <span>${opts.totalFiles} ${opts.totalFiles === 1 ? "file" : "files"}</span>
      <span class="gd-plus">+${opts.totalAdded}</span>
      <span class="gd-minus">-${opts.totalRemoved}</span>
    </div>
  </div>`;

    if (opts.error) {
        return `${style}<div class="gd-wrap">${header}<div class="gd-err">${esc(opts.error)}</div></div>`;
    }

    if (!opts.files.length) {
        return `${style}<div class="gd-wrap">${header}<div class="gd-empty">Working tree is clean — no uncommitted changes.</div></div>`;
    }

    const scopeClass = (s: DiffFileEntry["scope"]) =>
        s === "staged"
            ? "gd-b-staged"
            : s === "unstaged"
              ? "gd-b-unstaged"
              : s === "ref"
                ? "gd-b-ref"
                : "gd-b-untracked";

    const lineClass = (k: DiffLine["kind"]) =>
        k === "add"
            ? "gd-l-add"
            : k === "del"
              ? "gd-l-del"
              : k === "hunk"
                ? "gd-l-hunk"
                : k === "meta"
                  ? "gd-l-meta"
                  : "gd-l-ctx";

    const cmtIcon = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 10a2 2 0 0 1-2 2H6l-4 3V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/></svg>`;

    const items = opts.files
        .map((f) => {
            const linesHtml = f.lines.length
                ? f.lines
                      .map((l) => {
                          const canComment = l.kind === "add" || l.kind === "del" || l.kind === "ctx";
                          const lineNum = l.line ?? "";
                          const params = canComment
                              ? JSON.stringify({
                                    path: f.path,
                                    line: l.line ?? 0,
                                    snippet: l.text.slice(0, 240),
                                    ...(opts.agentId ? { agentId: opts.agentId } : {}),
                                })
                              : "";
                          const gutter = canComment
                              ? `<span class="gd-gutter"><button type="button" class="gd-cmt-btn" title="Комментировать строку ${lineNum}" hx-popup="git.commentPopup" hx-popup-params="${esc(params)}">${cmtIcon}<span class="gd-lnum">${lineNum}</span></button></span>`
                              : `<span class="gd-gutter"><span class="gd-lnum"></span></span>`;
                          const codeHtml = l.html !== undefined
                              ? `<span class="gd-sign">${esc(l.text.slice(0, 1) || " ")}</span>${l.html}`
                              : esc(l.text || " ");
                          const notesHtml = l.notes?.length
                              ? l.notes
                                    .map(
                                        (n) =>
                                            `<div class="gd-note"><span class="gd-note-author">${esc(n.author || "Агент")}:</span><span>${esc(n.text)}</span></div>`,
                                    )
                                    .join("")
                              : "";
                          return `<div class="gd-line ${lineClass(l.kind)}">${gutter}<span class="gd-code">${codeHtml}</span></div>${notesHtml}`;
                      })
                      .join("")
                : `<div class="gd-line gd-l-meta"><span class="gd-code">(no text diff)</span></div>`;
            return `<details class="gd-file"${f.openByDefault ? " open" : ""}>
  <summary>
    <span class="gd-file-left">
      <span class="gd-chev"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l4 4-4 4"/></svg></span>
      <span class="gd-path">${esc(f.path)}</span>
      <span class="gd-badge ${scopeClass(f.scope)}">${esc(f.statusLabel)}</span>
    </span>
    <span class="gd-file-right">
      ${f.added ? `<span class="gd-plus">+${f.added}</span>` : ""}
      ${f.removed ? `<span class="gd-minus">-${f.removed}</span>` : ""}
      <label class="gd-viewed" onclick="event.stopPropagation()" title="Отметить как просмотренное"><input type="checkbox"${f.viewed ? " checked" : ""} onchange="const d=this.closest('.gd-file');if(d)d.open=!this.checked;const w=this.closest('.gd-wrap');const c=w?.querySelector('.gd-viewed-count');if(c){const all=w.querySelectorAll('.gd-viewed input');const done=[...all].filter(i=>i.checked).length;c.textContent=done+'/'+all.length+' viewed';}"><span>Viewed</span></label>
    </span>
  </summary>
  <div class="gd-diff">${linesHtml}</div>
</details>`;
        })
        .join("\n");

    return `${style}<div class="gd-wrap">${header}<div class="gd-list">${items}</div></div>`;
}
