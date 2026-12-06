// Drag a board card to another column or between cards, or a list row into another status group: POST /issues/move with the new status and the card it now
// stands before. Delegated on document once, so a live refresh of the board needs nothing re-bound.
(() => {
    if (window.__issuesBoard) return;
    window.__issuesBoard = true;
    let dragged = null, fromValue = '';
    const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || '';
    const after = (list, y) => [...list.querySelectorAll('.is-card:not(.is-dragging)')]
        .find(card => { const r = card.getBoundingClientRect(); return y < r.top + r.height / 2; }) || null;
    document.addEventListener('dragstart', e => {
        const card = e.target.closest?.('.is-board .is-card');
        if (!card) return;
        dragged = card;
        fromValue = card.closest('.is-column')?.dataset.value || '';
        card.classList.add('is-dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', card.dataset.key);
    });
    document.addEventListener('dragover', e => {
        const list = dragged && e.target.closest?.('.is-board .is-col-cards');
        if (!list) return;
        e.preventDefault();
        const before = after(list, e.clientY);
        list.querySelector('.is-col-empty')?.remove();
        if (before) list.insertBefore(dragged, before); else list.appendChild(dragged);
    });
    document.addEventListener('dragend', () => { dragged?.classList.remove('is-dragging'); dragged = null; });
    // The list (issues.gridView grouped by status): drag a row into another status group to move it there.
    let row = null;
    const sectionOf = el => el?.closest?.('.is-list .is-lsec[data-status]');
    document.addEventListener('dragstart', e => {
        const r = e.target.closest?.('.is-list .is-lrow[draggable]');
        if (!r) return;
        row = r;
        r.classList.add('is-dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', r.dataset.key);
    });
    document.addEventListener('dragover', e => {
        const sec = row && sectionOf(e.target);
        document.querySelectorAll('.is-lsec.is-drop-here').forEach(x => { if (x !== sec) x.classList.remove('is-drop-here'); });
        if (!sec || sec === row.closest('.is-lsec')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        sec.classList.add('is-drop-here');
    });
    document.addEventListener('dragend', () => {
        row?.classList.remove('is-dragging'); row = null;
        document.querySelectorAll('.is-lsec.is-drop-here').forEach(x => x.classList.remove('is-drop-here'));
    });
    document.addEventListener('drop', e => {
        const sec = row && sectionOf(e.target);
        if (!sec || sec === row.closest('.is-lsec')) return;
        e.preventDefault();
        sec.classList.remove('is-drop-here');
        sec.querySelector('.is-lgroup')?.after(row);
        const body = new URLSearchParams({ key: row.dataset.key, status: sec.dataset.status });
        fetch(sec.closest('.is-list').dataset.moveUrl, { method: 'POST', body, headers: { 'x-csrf-token': csrf() } });
    });
    document.addEventListener('drop', e => {
        const list = dragged && e.target.closest?.('.is-board .is-col-cards');
        if (!list) return;
        e.preventDefault();
        const board = list.closest('.is-board');
        const next = dragged.nextElementSibling?.classList.contains('is-card') ? dragged.nextElementSibling : null;
        const prev = dragged.previousElementSibling?.classList.contains('is-card') ? dragged.previousElementSibling : null;
        const col = list.closest('.is-column');
        const field = col.dataset.field || 'status';
        const body = new URLSearchParams({ key: dragged.dataset.key, [field]: col.dataset.value ?? col.dataset.status });
        if (field === 'assignee') body.set('from', fromValue);
        if (next) body.set('before', next.dataset.key); else if (prev) body.set('after', prev.dataset.key);
        fetch(board.dataset.moveUrl, { method: 'POST', body, headers: { 'x-csrf-token': csrf() } });
    });
})();
