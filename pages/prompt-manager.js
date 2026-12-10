(() => {
    const storageKey = 'core-prompt-manager-v1';
    const list = document.getElementById('prompt-list');
    const search = document.getElementById('search-prompts');
    const storageStatus = document.getElementById('storage-status');
    const announcement = document.getElementById('announcement');
    const dialog = document.getElementById('prompt-dialog');
    const form = document.getElementById('prompt-form');
    const titleInput = document.getElementById('prompt-title');
    const categoryInput = document.getElementById('prompt-category');
    const contentInput = document.getElementById('prompt-content');
    const folderInput = document.getElementById('prompt-folder');
    const folderDialog = document.getElementById('folder-dialog');
    const folderName = document.getElementById('folder-name');
    const moveFolderDialog = document.getElementById('move-folder-dialog');
    const moveFolderDestination = document.getElementById('move-folder-destination');
    let editingId = null;
    let editingFolderId = null;
    let movingFolderId = null;
    let draggedFolderId = null;
    let currentFolderId = null;
    let filter = 'all';
    let prompts = [];
    let folders = [];
    let localPrompts = [];
    let localFolders = [];
    let auth;
    let database;
    let user = null;
    let promptsRef;
    let foldersRef;
    let subscriptions = [];
    let session = 0;
    let ready = false;
    let busy = false;
    let dirty = false;
    let baseline = { prompts: [], folders: [] };
    let remote = { prompts: null, folders: null };
    const workspace = document.getElementById('prompt-workspace');
    const signIn = document.getElementById('prompt-sign-in');
    const signOut = document.getElementById('prompt-sign-out');
    const importLocal = document.getElementById('import-local');
    const retrySave = document.getElementById('retry-save');

    try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
            const parsed = JSON.parse(saved);
            const savedPrompts = Array.isArray(parsed) ? parsed : parsed.prompts;
            const savedFolders = Array.isArray(parsed) ? [] : parsed.folders;
            if (!Array.isArray(savedPrompts) || !savedPrompts.every((prompt) => prompt && typeof prompt.id === 'string' && typeof prompt.title === 'string' && typeof prompt.category === 'string' && typeof prompt.content === 'string' && typeof prompt.favorite === 'boolean' && (prompt.folderId === undefined || prompt.folderId === null || typeof prompt.folderId === 'string')) || !Array.isArray(savedFolders) || !savedFolders.every((folder) => folder && typeof folder.id === 'string' && typeof folder.name === 'string' && (folder.parentId === null || typeof folder.parentId === 'string'))) throw new Error('Invalid data');
            localPrompts = savedPrompts.map((prompt) => ({ ...prompt, folderId: prompt.folderId || null }));
            localFolders = savedFolders;
        }
    } catch {
        storageStatus.textContent = 'The browser backup could not be read. It has not been changed.';
    }

    function updateControls() {
        workspace.hidden = !ready;
        workspace.inert = busy || dirty;
        signOut.disabled = busy;
        importLocal.hidden = !user || !ready || (!localPrompts.length && !localFolders.length);
        importLocal.disabled = busy || dirty;
        retrySave.hidden = !dirty;
        retrySave.disabled = busy;
    }

    function errorMessage(error) {
        if (error.code === 'permission-denied') return 'Access denied. Publish the prompt manager Firestore rules and reload.';
        if (error.code === 'auth/unauthorized-domain') return 'Authorize this domain in Firebase Authentication.';
        return error.message || 'Check your connection and try again.';
    }

    function applyRemote() {
        if (!ready || busy || dirty) return;
        prompts = remote.prompts.map((item) => ({ ...item }));
        folders = remote.folders.map((item) => ({ ...item }));
        baseline = { prompts: prompts.map((item) => ({ ...item })), folders: folders.map((item) => ({ ...item })) };
        if (currentFolderId && !folders.some((folder) => folder.id === currentFolderId)) currentFolderId = null;
        render();
    }

    async function refreshRemote() {
        const snapshots = await Promise.all([promptsRef.get({ source: 'server' }), foldersRef.get({ source: 'server' })]);
        return {
            prompts: snapshots[0].docs.map((doc) => ({ ...doc.data(), id: doc.id })),
            folders: snapshots[1].docs.map((doc) => ({ ...doc.data(), id: doc.id }))
        };
    }

    async function save() {
        if (!ready || busy || !user) return;
        const startedSession = session;
        const changes = [];
        for (const [key, reference, items] of [['prompts', promptsRef, prompts], ['folders', foldersRef, folders]]) {
            const previous = new Map(baseline[key].map((item) => [item.id, item]));
            const current = new Map(items.map((item) => [item.id, item]));
            for (const item of items) {
                if (JSON.stringify(item) !== JSON.stringify(previous.get(item.id))) changes.push({ reference: reference.doc(item.id), item: { ...item } });
            }
            for (const item of baseline[key]) {
                if (!current.has(item.id)) changes.push({ reference: reference.doc(item.id), item: null });
            }
        }
        if (!changes.length) return;
        dirty = true;
        busy = true;
        updateControls();
        storageStatus.textContent = 'Saving to your Google account...';
        try {
            for (let offset = 0; offset < changes.length; offset += 400) {
                const batch = database.batch();
                changes.slice(offset, offset + 400).forEach(({ reference, item }) => item ? batch.set(reference, item) : batch.delete(reference));
                await batch.commit();
            }
            const refreshed = await refreshRemote();
            if (startedSession !== session) return;
            remote = refreshed;
            dirty = false;
            storageStatus.textContent = 'Saved privately to your Google account.';
        } catch (error) {
            if (startedSession !== session) return;
            storageStatus.textContent = `Not saved. ${errorMessage(error)} Retry before leaving this page.`;
        } finally {
            if (startedSession === session) {
                busy = false;
                updateControls();
                applyRemote();
            }
        }
    }

    function icon(name) {
        const element = document.createElement('i');
        element.dataset.lucide = name;
        element.setAttribute('aria-hidden', 'true');
        return element;
    }

    function action(label, iconName, className, handler) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.append(icon(iconName), document.createTextNode(label));
        button.addEventListener('click', handler);
        return button;
    }

    function folderPath(folderId) {
        const path = [];
        const visited = new Set();
        while (folderId && !visited.has(folderId)) {
            visited.add(folderId);
            const folder = folders.find((item) => item.id === folderId);
            if (!folder) break;
            path.unshift(folder);
            folderId = folder.parentId;
        }
        return path;
    }

    function inCurrentFolder(folderId) {
        return currentFolderId === null || folderId === currentFolderId || folderPath(folderId).some((folder) => folder.id === currentFolderId);
    }

    function canMoveFolder(folderId, destinationId) {
        const folder = folders.find((item) => item.id === folderId);
        return Boolean(folder) && folder.parentId !== destinationId && (destinationId === null || (folders.some((item) => item.id === destinationId) && !folderPath(destinationId).some((item) => item.id === folderId)));
    }

    function moveFolder(folderId, destinationId) {
        if (!canMoveFolder(folderId, destinationId)) return;
        const folder = folders.find((item) => item.id === folderId);
        folder.parentId = destinationId;
        save();
        render();
        announcement.textContent = `Moved ${folder.name} to ${destinationId ? folderPath(destinationId).map((item) => item.name).join(' / ') : 'Library'}`;
    }

    function makeFolderDropTarget(element, destinationId) {
        element.addEventListener('dragover', (event) => {
            if (!draggedFolderId || !canMoveFolder(draggedFolderId, destinationId)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            element.classList.add('folder-drop-target');
        });
        element.addEventListener('dragleave', (event) => {
            if (!element.contains(event.relatedTarget)) element.classList.remove('folder-drop-target');
        });
        element.addEventListener('drop', (event) => {
            event.preventDefault();
            element.classList.remove('folder-drop-target');
            if (draggedFolderId) moveFolder(draggedFolderId, destinationId);
            draggedFolderId = null;
        });
    }

    function openMoveFolderDialog(folder) {
        movingFolderId = folder.id;
        document.getElementById('move-folder-title').textContent = `Move ${folder.name}`;
        moveFolderDestination.replaceChildren();
        const destinations = [{ id: null, name: 'Library' }, ...folders.slice().sort((first, second) => folderPath(first.id).map((item) => item.name).join(' / ').localeCompare(folderPath(second.id).map((item) => item.name).join(' / ')))];
        destinations.forEach((destination) => {
            if (destination.id !== folder.parentId && !canMoveFolder(folder.id, destination.id)) return;
            const option = document.createElement('option');
            option.value = destination.id || '';
            option.textContent = destination.id ? ['Library', ...folderPath(destination.id).map((item) => item.name)].join(' / ') : 'Library';
            moveFolderDestination.append(option);
        });
        moveFolderDestination.value = folder.parentId || '';
        moveFolderDialog.showModal();
        document.body.classList.add('prompt-dialog-open');
        moveFolderDestination.focus();
    }

    function clearFilters() {
        search.value = '';
        filter = 'all';
        document.querySelectorAll('[data-filter]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.filter === 'all')));
    }

    function openFolderEditor(folder) {
        editingFolderId = folder?.id || null;
        document.getElementById('folder-dialog-title').textContent = folder ? 'Rename Folder' : 'New Folder';
        folderName.value = folder?.name || '';
        folderDialog.showModal();
        document.body.classList.add('prompt-dialog-open');
        folderName.focus();
    }

    function openEditor(prompt) {
        editingId = prompt?.id || null;
        document.getElementById('dialog-title').textContent = prompt ? 'Edit Prompt' : 'New Prompt';
        titleInput.value = prompt?.title || '';
        categoryInput.value = prompt?.category || '';
        contentInput.value = prompt?.content || '';
        folderInput.replaceChildren();
        const root = document.createElement('option');
        root.value = '';
        root.textContent = 'Library';
        folderInput.append(root);
        folders.slice().sort((first, second) => folderPath(first.id).map((folder) => folder.name).join(' / ').localeCompare(folderPath(second.id).map((folder) => folder.name).join(' / '))).forEach((folder) => {
            const option = document.createElement('option');
            option.value = folder.id;
            option.textContent = folderPath(folder.id).map((item) => item.name).join(' / ');
            folderInput.append(option);
        });
        folderInput.value = prompt ? (prompt.folderId || '') : (currentFolderId || '');
        dialog.showModal();
        document.body.classList.add('prompt-dialog-open');
        titleInput.focus();
    }

    async function copyPrompt(prompt, button) {
        try {
            if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
            await navigator.clipboard.writeText(prompt.content);
            button.lastChild.textContent = 'Copied';
            announcement.textContent = `Copied ${prompt.title}`;
            setTimeout(() => { button.lastChild.textContent = 'Copy'; }, 2000);
        } catch {
            announcement.textContent = 'Copy failed. Open the prompt to select and copy its text.';
            alert('Copy failed. Open the prompt to select and copy its text.');
        }
    }

    function render() {
        const query = search.value.trim().toLowerCase();
        const searching = Boolean(query) || filter === 'favorites';
        const visible = prompts.filter((prompt) => (searching ? inCurrentFolder(prompt.folderId) : prompt.folderId === currentFolderId) && (filter === 'all' || prompt.favorite) && `${prompt.title}\n${prompt.category}\n${prompt.content}\n${folderPath(prompt.folderId).map((folder) => folder.name).join(' ')}`.toLowerCase().includes(query));
        const breadcrumbs = document.getElementById('breadcrumbs');
        breadcrumbs.replaceChildren();
        const path = [{ id: null, name: 'Library' }, ...folderPath(currentFolderId)];
        path.forEach((folder, index) => {
            if (index) breadcrumbs.append(document.createTextNode(' / '));
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = folder.name;
            if (index === path.length - 1) button.setAttribute('aria-current', 'page');
            button.addEventListener('click', () => { currentFolderId = folder.id; render(); });
            makeFolderDropTarget(button, folder.id);
            breadcrumbs.append(button);
        });
        document.getElementById('add-folder').title = 'Create a folder here';
        const folderSection = document.getElementById('folder-section');
        folderSection.hidden = searching;
        const folderList = document.getElementById('folder-list');
        folderList.replaceChildren();
        const children = folders.filter((folder) => folder.parentId === currentFolderId).sort((first, second) => first.name.localeCompare(second.name));
        document.getElementById('folder-count').textContent = `${children.length} ${children.length === 1 ? 'folder' : 'folders'}`;
        if (!children.length) {
            const empty = document.createElement('p');
            empty.className = 'folder-empty';
            empty.textContent = 'No folders here yet.';
            folderList.append(empty);
        }
        children.forEach((folder) => {
            const card = document.createElement('article');
            card.className = 'folder-card';
            card.draggable = true;
            card.addEventListener('dragstart', (event) => {
                draggedFolderId = folder.id;
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', folder.id);
                card.classList.add('folder-dragging');
            });
            card.addEventListener('dragend', () => {
                draggedFolderId = null;
                document.querySelectorAll('.folder-dragging, .folder-drop-target').forEach((item) => item.classList.remove('folder-dragging', 'folder-drop-target'));
            });
            makeFolderDropTarget(card, folder.id);
            const open = document.createElement('button');
            open.type = 'button';
            open.className = 'folder-open';
            open.append(icon('folder'));
            const details = document.createElement('span');
            const name = document.createElement('strong');
            name.textContent = folder.name;
            const count = document.createElement('small');
            const total = prompts.filter((prompt) => prompt.folderId === folder.id || folderPath(prompt.folderId).some((item) => item.id === folder.id)).length;
            count.textContent = `${total} ${total === 1 ? 'prompt' : 'prompts'}`;
            details.append(name, count);
            open.append(details);
            open.addEventListener('click', () => { currentFolderId = folder.id; render(); });
            const actions = document.createElement('div');
            actions.className = 'folder-actions';
            const rename = action('', 'pencil', 'icon-button', () => openFolderEditor(folder));
            rename.setAttribute('aria-label', `Rename ${folder.name}`);
            rename.title = `Rename ${folder.name}`;
            const renameFallback = document.createElement('span');
            renameFallback.className = 'icon-fallback';
            renameFallback.setAttribute('aria-hidden', 'true');
            renameFallback.textContent = '\u270e';
            rename.append(renameFallback);
            const move = action('', 'folder-input', 'icon-button', () => openMoveFolderDialog(folder));
            move.setAttribute('aria-label', `Move ${folder.name}`);
            move.title = `Move ${folder.name}`;
            const moveFallback = document.createElement('span');
            moveFallback.className = 'icon-fallback';
            moveFallback.setAttribute('aria-hidden', 'true');
            moveFallback.textContent = '\u2192';
            move.append(moveFallback);
            const remove = action('', 'trash-2', 'icon-button', () => {
                if (!confirm(`Delete "${folder.name}"? Its prompts and subfolders will be moved up one level.`)) return;
                prompts.forEach((prompt) => { if (prompt.folderId === folder.id) prompt.folderId = folder.parentId; });
                folders.forEach((item) => { if (item.parentId === folder.id) item.parentId = folder.parentId; });
                folders = folders.filter((item) => item.id !== folder.id);
                save();
                render();
                announcement.textContent = 'Folder deleted; contents moved up one level';
            });
            remove.setAttribute('aria-label', `Delete ${folder.name}`);
            remove.title = `Delete ${folder.name}`;
            const removeFallback = document.createElement('span');
            removeFallback.className = 'icon-fallback';
            removeFallback.setAttribute('aria-hidden', 'true');
            removeFallback.textContent = '\u00d7';
            remove.append(removeFallback);
            actions.append(move, rename, remove);
            card.append(open, actions);
            folderList.append(card);
        });
        document.getElementById('prompt-count').textContent = `${visible.length} ${visible.length === 1 ? 'prompt' : 'prompts'}`;
        list.replaceChildren();
        if (!visible.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            const heading = document.createElement('strong');
            heading.textContent = searching ? 'No prompts found' : 'No prompts here yet';
            const description = document.createElement('p');
            description.textContent = searching ? 'Try a different search or filter.' : 'Add a prompt here, or open a folder.';
            empty.append(heading, description);
            list.append(empty);
        }
        visible.forEach((prompt) => {
            const card = document.createElement('article');
            card.className = 'prompt-card';
            const heading = document.createElement('div');
            heading.className = 'card-heading';
            const details = document.createElement('div');
            const title = document.createElement('h3');
            title.textContent = prompt.title;
            details.append(title);
            if (prompt.category) {
                const category = document.createElement('span');
                category.className = 'prompt-category';
                category.textContent = prompt.category;
                details.append(category);
            }
            if (searching && prompt.folderId !== currentFolderId) {
                const location = document.createElement('p');
                location.className = 'prompt-location';
                location.textContent = ['Library', ...folderPath(prompt.folderId).map((folder) => folder.name)].join(' / ');
                details.append(location);
            }
            const favorite = document.createElement('button');
            favorite.type = 'button';
            favorite.className = 'icon-button';
            favorite.setAttribute('aria-pressed', String(prompt.favorite));
            favorite.setAttribute('aria-label', prompt.favorite ? 'Remove from favorites' : 'Add to favorites');
            favorite.title = prompt.favorite ? 'Remove from favorites' : 'Add to favorites';
            const fallback = document.createElement('span');
            fallback.className = 'icon-fallback';
            fallback.setAttribute('aria-hidden', 'true');
            fallback.textContent = prompt.favorite ? '\u2605' : '\u2606';
            favorite.append(icon('star'), fallback);
            favorite.addEventListener('click', () => { prompt.favorite = !prompt.favorite; save(); render(); });
            heading.append(details, favorite);
            const content = document.createElement('p');
            content.className = 'prompt-content';
            content.id = `prompt-content-${prompt.id}`;
            content.textContent = prompt.content;
            content.hidden = prompt.expanded !== true;
            const actions = document.createElement('div');
            actions.className = 'card-actions';
            const toggle = action(content.hidden ? 'Show prompt' : 'Hide prompt', 'chevron-down', 'secondary-button', () => {
                prompt.expanded = content.hidden;
                content.hidden = !prompt.expanded;
                toggle.setAttribute('aria-expanded', String(prompt.expanded));
                toggle.lastChild.textContent = prompt.expanded ? 'Hide prompt' : 'Show prompt';
                save();
            });
            toggle.setAttribute('aria-expanded', String(!content.hidden));
            toggle.setAttribute('aria-controls', content.id);
            const copy = action('Copy', 'copy', 'primary-button', () => copyPrompt(prompt, copy));
            const edit = action('Edit', 'pencil', 'secondary-button', () => openEditor(prompt));
            const remove = action('Delete', 'trash-2', 'secondary-button', () => {
                if (!confirm(`Delete "${prompt.title}"?`)) return;
                prompts = prompts.filter((item) => item.id !== prompt.id);
                save();
                render();
                announcement.textContent = 'Prompt deleted';
            });
            actions.append(toggle, copy, edit, remove);
            card.append(heading, content, actions);
            list.append(card);
        });
        window.lucide?.createIcons();
    }

    document.getElementById('add-prompt').addEventListener('click', () => openEditor());
    document.getElementById('add-folder').addEventListener('click', () => openFolderEditor());
    document.getElementById('close-dialog').addEventListener('click', () => dialog.close());
    document.getElementById('cancel-dialog').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => document.body.classList.remove('prompt-dialog-open'));
    document.getElementById('close-folder-dialog').addEventListener('click', () => folderDialog.close());
    document.getElementById('cancel-folder-dialog').addEventListener('click', () => folderDialog.close());
    folderDialog.addEventListener('close', () => document.body.classList.remove('prompt-dialog-open'));
    document.getElementById('close-move-folder-dialog').addEventListener('click', () => moveFolderDialog.close());
    document.getElementById('cancel-move-folder-dialog').addEventListener('click', () => moveFolderDialog.close());
    moveFolderDialog.addEventListener('close', () => document.body.classList.remove('prompt-dialog-open'));
    document.getElementById('move-folder-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const destinationId = moveFolderDestination.value || null;
        moveFolderDialog.close();
        moveFolder(movingFolderId, destinationId);
    });
    document.getElementById('folder-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const name = folderName.value.trim();
        if (!name) return;
        const existing = folders.find((folder) => folder.id === editingFolderId);
        if (existing) existing.name = name;
        else folders.push({ id: crypto.randomUUID(), name, parentId: currentFolderId });
        save();
        clearFilters();
        folderDialog.close();
        render();
        announcement.textContent = existing ? 'Folder renamed' : 'Folder added';
    });
    search.addEventListener('input', render);
    document.querySelectorAll('[data-filter]').forEach((button) => button.addEventListener('click', () => {
        filter = button.dataset.filter;
        document.querySelectorAll('[data-filter]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
        render();
    }));
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const title = titleInput.value.trim();
        const content = contentInput.value;
        if (!title || !content.trim()) return;
        const existing = prompts.find((prompt) => prompt.id === editingId);
        if (existing) {
            existing.title = title;
            existing.category = categoryInput.value.trim();
            existing.content = content;
            existing.folderId = folderInput.value || null;
        } else {
            prompts.unshift({ id: crypto.randomUUID(), title, category: categoryInput.value.trim(), content, favorite: false, folderId: folderInput.value || null });
        }
        save();
        currentFolderId = folderInput.value || null;
        clearFilters();
        dialog.close();
        render();
        announcement.textContent = existing ? 'Prompt updated' : 'Prompt added';
    });

    signIn.addEventListener('click', async () => {
        if (!auth) return;
        signIn.disabled = true;
        try { await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()); }
        catch (error) { storageStatus.textContent = errorMessage(error); }
        finally { signIn.disabled = false; }
    });
    signOut.addEventListener('click', async () => {
        if (dirty && !confirm('Your changes have not been saved. Sign out and discard them?')) return;
        try { await auth.signOut(); }
        catch (error) { storageStatus.textContent = errorMessage(error); }
    });
    retrySave.addEventListener('click', save);
    window.addEventListener('beforeunload', (event) => {
        if (!dirty && !busy) return;
        event.preventDefault();
        event.returnValue = '';
    });
    importLocal.addEventListener('click', async () => {
        if (!ready || busy || dirty || !user) return;
        if (!confirm(`Import ${localPrompts.length} prompts and ${localFolders.length} folders from this browser into this Google account? Existing records will not be overwritten.`)) return;
        const startedSession = session;
        const records = [
            ...localFolders.map((item) => ({ reference: foldersRef.doc(item.id), item })),
            ...localPrompts.map((item) => ({ reference: promptsRef.doc(item.id), item }))
        ];
        busy = true;
        updateControls();
        storageStatus.textContent = 'Importing browser prompts...';
        try {
            for (let offset = 0; offset < records.length; offset += 100) {
                const chunk = records.slice(offset, offset + 100);
                await database.runTransaction(async (transaction) => {
                    const snapshots = await Promise.all(chunk.map(({ reference }) => transaction.get(reference)));
                    chunk.forEach(({ reference, item }, index) => {
                        if (!snapshots[index].exists) transaction.set(reference, item);
                    });
                });
            }
            const refreshed = await refreshRemote();
            if (startedSession !== session) return;
            remote = refreshed;
            storageStatus.textContent = 'Browser prompts imported. The original browser backup remains unchanged.';
        } catch (error) {
            if (startedSession !== session) return;
            storageStatus.textContent = `Import incomplete. ${errorMessage(error)} Your browser backup is unchanged; you can retry.`;
        } finally {
            if (startedSession === session) {
                busy = false;
                updateControls();
                applyRemote();
            }
        }
    });

    function onUser(nextUser) {
        session += 1;
        const startedSession = session;
        subscriptions.forEach((unsubscribe) => unsubscribe());
        subscriptions = [];
        user = nextUser;
        prompts = [];
        folders = [];
        baseline = { prompts: [], folders: [] };
        remote = { prompts: null, folders: null };
        ready = false;
        busy = false;
        dirty = false;
        currentFolderId = null;
        clearFilters();
        [dialog, folderDialog, moveFolderDialog].forEach((item) => { if (item.open) item.close(); });
        signIn.hidden = Boolean(user);
        signOut.hidden = !user;
        document.getElementById('prompt-account').textContent = user ? user.displayName || user.email || 'Google account' : '';
        storageStatus.textContent = user ? 'Loading your private prompt library...' : 'Sign in with Google to access your prompts.';
        updateControls();
        render();
        if (!user) return;
        const owner = database.collection('users').doc(user.uid);
        promptsRef = owner.collection('prompts');
        foldersRef = owner.collection('promptFolders');
        let failed = false;
        const watch = (reference, key) => reference.onSnapshot({ includeMetadataChanges: true }, (snapshot) => {
            if (startedSession !== session || failed || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
            remote[key] = snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
            ready = Boolean(remote.prompts && remote.folders);
            updateControls();
            if (ready && !busy && !dirty) storageStatus.textContent = 'Synced privately to your Google account.';
            applyRemote();
        }, (error) => {
            if (startedSession !== session) return;
            failed = true;
            ready = false;
            updateControls();
            storageStatus.textContent = errorMessage(error);
        });
        subscriptions.push(watch(promptsRef, 'prompts'), watch(foldersRef, 'folders'));
    }

    try {
        if (!window.firebase?.auth || !window.firebase?.firestore || !window.CORE_FIREBASE_CONFIG) throw new Error('Firebase is unavailable. Check your connection and reload.');
        const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(window.CORE_FIREBASE_CONFIG);
        auth = app.auth();
        database = app.firestore();
        signIn.disabled = false;
        auth.onAuthStateChanged(onUser, (error) => { onUser(null); storageStatus.textContent = errorMessage(error); });
    } catch (error) { storageStatus.textContent = errorMessage(error); }
    render();
})();