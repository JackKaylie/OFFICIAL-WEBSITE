(() => {
    const element = (id) => document.getElementById(id);
    let auth;
    let database;
    let user = null;
    let sectionsRef;
    let tasksRef;
    let sections = [];
    let tasks = [];
    let subscriptions = [];
    let session = 0;
    let ready = false;
    let busy = false;
    let activeSection = 'all';
    let filter = 'open';
    let visibleLimit = 80;
    let editingSection = null;
    let editingTask = null;
    const expandedTasks = new Set();
    const priorities = { high: 0, normal: 1, low: 2 };

    function icon(name) {
        const node = document.createElement('i');
        node.dataset.lucide = name;
        node.setAttribute('aria-hidden', 'true');
        return node;
    }

    function icons() { window.lucide?.createIcons(); }

    function message(error) {
        if (error.code === 'permission-denied') return 'Access denied. Publish the task manager Firestore rules, then reload.';
        if (error.code === 'unavailable') return 'Connection unavailable. Reconnect and try again.';
        return error.message || 'Could not save. Please try again.';
    }

    function controls() {
        document.querySelectorAll('[data-write]').forEach((button) => { button.disabled = !ready || busy; });
        element('task-add').disabled = !ready || busy || !sections.length;
        element('task-bulk').disabled = !ready || busy || !sections.length;
        element('task-export').disabled = !ready || busy;
        document.querySelectorAll('.task-row input, .task-row button').forEach((input) => { input.disabled = !ready || busy; });
    }

    async function write(action, errorId, onSuccess = () => {}) {
        if (!ready || busy || !user) return;
        const startedSession = session;
        busy = true;
        controls();
        element(errorId).textContent = '';
        element('task-status').textContent = 'Saving...';
        try {
            await action();
            if (startedSession !== session) return;
            element('task-status').textContent = 'Saved privately to your account';
            onSuccess();
        } catch (error) {
            if (startedSession !== session) return;
            element(errorId).textContent = message(error);
            element('task-status').textContent = 'Not saved. ' + message(error);
        } finally {
            if (startedSession === session) {
                busy = false;
                controls();
            }
        }
    }

    function textNode(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        node.textContent = text;
        return node;
    }

    function renderSections() {
        const nav = element('section-list');
        nav.replaceChildren();
        [{ id: 'all', name: 'All tasks' }, ...sections].forEach((section) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.id = `section-${section.id}`;
            button.setAttribute('aria-current', section.id === activeSection ? 'page' : 'false');
            button.append(icon(section.id === 'all' ? 'layers' : 'folder'), textNode('span', 'section-name', section.name), textNode('span', 'section-count', String(tasks.filter((task) => !task.done && (section.id === 'all' || task.sectionId === section.id)).length)));
            button.addEventListener('click', () => {
                activeSection = section.id;
                visibleLimit = 80;
                render();
            });
            nav.append(button);
        });
    }

    function today() {
        const date = new Date();
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    function renderTasks() {
        const scoped = tasks.filter((task) => activeSection === 'all' || task.sectionId === activeSection);
        const done = scoped.filter((task) => task.done).length;
        element('view-title').textContent = sections.find((section) => section.id === activeSection)?.name || 'All tasks';
        element('section-edit').hidden = activeSection === 'all';
        element('task-summary').textContent = `${scoped.length - done} open ${scoped.length - done === 1 ? 'task' : 'tasks'}`;
        element('task-progress').max = scoped.length || 1;
        element('task-progress').value = done;
        element('task-progress-label').textContent = `${done} / ${scoped.length} done`;
        const query = element('task-search').value.trim().toLowerCase();
        const visible = scoped.filter((task) => (filter === 'all' || task.done === (filter === 'done')) && `${task.title}\n${task.notes}\n${task.steps.map((step) => step.title).join('\n')}`.toLowerCase().includes(query));
        const sort = element('task-sort').value;
        visible.sort((first, second) => {
            if (sort === 'priority') return priorities[first.priority] - priorities[second.priority] || second.createdAt - first.createdAt;
            if (sort === 'due') return (first.due || '9999-99-99').localeCompare(second.due || '9999-99-99') || second.createdAt - first.createdAt;
            return sort === 'oldest' ? first.createdAt - second.createdAt : second.createdAt - first.createdAt;
        });
        const list = element('task-list');
        list.replaceChildren();
        if (!visible.length) list.append(textNode('p', 'task-empty', !sections.length ? 'No sections yet.' : query ? 'No matching tasks.' : !scoped.length ? 'No tasks yet.' : filter === 'open' ? 'All caught up.' : 'No completed tasks yet.'));
        visible.slice(0, visibleLimit).forEach((task) => {
            const row = document.createElement('article');
            row.className = `task-row${task.done ? ' is-done' : ''}`;
            const main = document.createElement('div');
            main.className = 'task-row-main';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.id = `check-${task.id}`;
            checkbox.checked = task.done;
            checkbox.addEventListener('change', () => {
                const done = checkbox.checked;
                checkbox.checked = task.done;
                write(() => tasksRef.doc(task.id).update({ done, steps: task.steps.map((step) => ({ ...step, done })), updatedAt: Date.now() }), 'task-status');
            });
            const copy = document.createElement('div');
            copy.className = 'task-copy';
            const title = textNode('label', 'task-title', task.title);
            title.htmlFor = checkbox.id;
            copy.append(title);
            if (task.notes) copy.append(textNode('p', 'task-note', task.notes));
            const meta = document.createElement('div');
            meta.className = 'task-meta';
            meta.append(textNode('span', '', sections.find((section) => section.id === task.sectionId)?.name || 'Unfiled'), textNode('span', task.priority, `${task.priority[0].toUpperCase()}${task.priority.slice(1)} priority`));
            if (task.due) meta.append(textNode('span', task.due < today() && !task.done ? 'overdue' : '', `${task.due < today() && !task.done ? 'Overdue' : 'Due'} ${task.due}`));
            copy.append(meta);
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'task-icon';
            edit.title = `Edit ${task.title}`;
            edit.setAttribute('aria-label', edit.title);
            edit.append(icon('pencil'));
            edit.addEventListener('click', () => openTask(task));
            main.append(checkbox, copy, edit);
            row.append(main);
            if (task.steps.length) {
                const details = document.createElement('details');
                details.className = 'task-subtasks';
                details.open = expandedTasks.has(task.id);
                details.addEventListener('toggle', () => {
                    if (!details.isConnected) return;
                    if (details.open) expandedTasks.add(task.id);
                    else expandedTasks.delete(task.id);
                });
                details.append(textNode('summary', '', `${task.steps.filter((step) => step.done).length} / ${task.steps.length} subtasks`));
                task.steps.forEach((step) => {
                    const label = document.createElement('label');
                    label.className = 'task-step';
                    const check = document.createElement('input');
                    check.type = 'checkbox';
                    check.checked = step.done;
                    check.id = `step-${task.id}-${step.id}`;
                    check.addEventListener('change', () => {
                        const done = check.checked;
                        check.checked = step.done;
                        const steps = task.steps.map((item) => item.id === step.id ? { ...item, done } : item);
                        write(() => tasksRef.doc(task.id).update({ steps, done: steps.every((item) => item.done), updatedAt: Date.now() }), 'task-status');
                    });
                    label.append(check, textNode('span', '', step.title));
                    details.append(label);
                });
                row.append(details);
            }
            list.append(row);
        });
        element('task-more').hidden = visible.length <= visibleLimit;
    }

    function render() {
        if (activeSection !== 'all' && !sections.some((section) => section.id === activeSection)) activeSection = 'all';
        const focusedId = document.activeElement?.id;
        renderSections();
        renderTasks();
        controls();
        icons();
        if (focusedId) element(focusedId)?.focus({ preventScroll: true });
    }

    function fillSections(select) {
        select.replaceChildren();
        sections.forEach((section) => {
            const option = document.createElement('option');
            option.value = section.id;
            option.textContent = section.name;
            select.append(option);
        });
        select.value = activeSection === 'all' ? sections[0]?.id || '' : activeSection;
    }

    function openTask(task = null) {
        if (!ready || busy || !sections.length) return;
        editingTask = task;
        element('task-form').reset();
        element('task-error').textContent = '';
        element('task-dialog-title').textContent = task ? 'Edit task' : 'New task';
        element('task-delete').hidden = !task;
        fillSections(element('task-section'));
        if (task) {
            element('task-title').value = task.title;
            element('task-section').value = task.sectionId;
            element('task-notes').value = task.notes;
            element('task-priority').value = task.priority;
            element('task-due').value = task.due;
            element('task-steps').value = task.steps.map((step) => step.title).join('\n');
        }
        element('task-dialog').showModal();
        element('task-title').focus();
    }

    function openSection(section = null) {
        if (!ready || busy) return;
        editingSection = section;
        element('section-form').reset();
        element('section-error').textContent = '';
        element('section-name').value = section?.name || '';
        element('section-dialog-title').textContent = section ? 'Edit section' : 'New section';
        element('section-delete').hidden = !section;
        element('section-dialog').showModal();
        element('section-name').focus();
    }

    function normalizeTask(value) {
        if (!value || typeof value.title !== 'string' || !value.title.trim() || value.title.trim().length > 240) throw new Error('Each task needs a title of 1-240 characters.');
        const notes = value.notes ?? '';
        const priority = value.priority ?? 'normal';
        const due = value.due ?? '';
        if (typeof notes !== 'string' || notes.length > 10000) throw new Error('Task notes must be text, up to 10,000 characters.');
        if (!Object.hasOwn(priorities, priority)) throw new Error('Priority must be high, normal, or low.');
        if (typeof due !== 'string' || (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(Date.parse(`${due}T12:00:00`)) || new Date(`${due}T12:00:00`).toISOString().slice(0, 10) !== due))) throw new Error('Use a valid YYYY-MM-DD due date.');
        const rawSteps = value.steps ?? [];
        if (!Array.isArray(rawSteps) || rawSteps.length > 200) throw new Error('A task can have up to 200 subtasks; split larger checklists into separate tasks.');
        const steps = rawSteps.map((step) => {
            const rawTitle = typeof step === 'string' ? step : step?.title;
            const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
            if (typeof title !== 'string' || !title || title.length > 240) throw new Error('Subtask titles must be 1-240 characters.');
            return { id: crypto.randomUUID(), title, done: typeof step === 'object' && step.done === true };
        });
        return { title: value.title.trim(), notes, priority, due, steps, done: value.done === true };
    }

    function parseBulk(text) {
        const trimmed = text.trim().replace(/^```(?:json|text)?\s*\n/i, '').replace(/\n```\s*$/, '');
        let values;
        if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
            const parsed = JSON.parse(trimmed);
            values = Array.isArray(parsed) ? parsed : parsed.tasks;
            if (!Array.isArray(values)) throw new Error('JSON must be an array of tasks or an object with a tasks array.');
        } else {
            values = trimmed.split(/\r?\n/).map((line) => line.replace(/^\s*(?:(?:[-*\u2022]|\d+[.)])\s+)?(?:\[[ xX]\]\s*)?/, '').trim()).filter(Boolean);
        }
        if (!values.length) throw new Error('Add at least one task.');
        return values.map((value) => normalizeTask(typeof value === 'string' ? { title: value } : value));
    }

    element('section-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const name = element('section-name').value.trim();
        if (!name) { element('section-error').textContent = 'Enter a section name.'; return; }
        const reference = editingSection ? sectionsRef.doc(editingSection.id) : sectionsRef.doc();
        write(() => reference.set({ name, createdAt: editingSection?.createdAt || Date.now() }), 'section-error', () => {
            activeSection = reference.id;
            element('section-dialog').close();
            render();
        });
    });

    element('task-form').addEventListener('submit', (event) => {
        event.preventDefault();
        let data;
        try {
            data = normalizeTask({ title: element('task-title').value, notes: element('task-notes').value, priority: element('task-priority').value, due: element('task-due').value, steps: element('task-steps').value.split(/\r?\n/).map((title) => title.trim()).filter(Boolean), done: editingTask?.done || false });
            const previous = [...(editingTask?.steps || [])];
            data.steps = data.steps.map((step) => {
                const index = previous.findIndex((item) => item.title === step.title);
                if (index === -1) return step;
                return previous.splice(index, 1)[0];
            });
            if (data.steps.length) data.done = data.steps.every((step) => step.done);
            data.sectionId = element('task-section').value;
            if (!sections.some((section) => section.id === data.sectionId)) throw new Error('Choose an existing section.');
        } catch (error) { element('task-error').textContent = message(error); return; }
        const reference = editingTask ? tasksRef.doc(editingTask.id) : tasksRef.doc();
        write(() => reference.set({ ...data, createdAt: editingTask?.createdAt || Date.now(), updatedAt: Date.now() }), 'task-error', () => element('task-dialog').close());
    });

    element('task-delete').addEventListener('click', () => {
        if (!editingTask || !window.confirm(`Delete "${editingTask.title}"?`)) return;
        write(() => tasksRef.doc(editingTask.id).delete(), 'task-error', () => element('task-dialog').close());
    });

    element('section-delete').addEventListener('click', () => {
        if (!editingSection || !window.confirm(`Delete "${editingSection.name}"? Its tasks will remain in All tasks until you move them to another section.`)) return;
        write(() => sectionsRef.doc(editingSection.id).delete(), 'section-error', () => element('section-dialog').close());
    });

    element('bulk-form').addEventListener('submit', (event) => {
        event.preventDefault();
        let values;
        const sectionId = element('bulk-section').value;
        try {
            values = parseBulk(element('bulk-text').value);
            if (!sections.some((section) => section.id === sectionId)) throw new Error('Choose an existing section.');
        } catch (error) { element('bulk-error').textContent = message(error); return; }
        const reference = tasksRef;
        const startedSession = session;
        let added = 0;
        write(async () => {
            for (let offset = 0; offset < values.length; offset += 400) {
                if (session !== startedSession) return;
                const batch = database.batch();
                values.slice(offset, offset + 400).forEach((value, index) => batch.set(reference.doc(), { ...value, sectionId, createdAt: Date.now() + index, updatedAt: Date.now() }));
                try { await batch.commit(); } catch (error) {
                    if (session !== startedSession) return;
                    element('bulk-text').value = JSON.stringify(values.slice(offset), null, 2);
                    throw new Error(`${added} tasks added. The remaining tasks are still in the editor. ${message(error)}`);
                }
                added += Math.min(400, values.length - offset);
                if (session === startedSession) element('task-status').textContent = `Adding tasks: ${added} / ${values.length}`;
            }
        }, 'bulk-error', () => {
            element('bulk-dialog').close();
            element('task-status').textContent = `${added} tasks added privately`;
        });
    });

    element('copy-prompt').addEventListener('click', async () => {
        const name = sections.find((section) => section.id === element('bulk-section').value)?.name || 'my project';
        const prompt = `Help me plan actionable next steps for "${name}". Ask me about my goals, current progress, constraints, and ideas first. Then generate concrete, non-duplicate tasks. Return only a JSON array of objects with title (max 240 characters), notes, priority (high/normal/low), due (YYYY-MM-DD or empty string), and steps (array of short subtask strings, max 200 per task). Do not invent deadlines. I will paste the result into my task manager. No private task data is included in this prompt.`;
        try { await navigator.clipboard.writeText(prompt); element('bulk-error').textContent = 'AI prompt copied.'; }
        catch { element('bulk-error').textContent = 'Clipboard unavailable. Open this page over HTTPS or localhost.'; }
    });

    element('bulk-file').addEventListener('change', async (event) => {
        const file = event.target.files[0];
        if (!file) return;
        const startedSession = session;
        try {
            if (file.size > 10 * 1024 * 1024) throw new Error('Import a file smaller than 10 MB, or split it into multiple lists.');
            const text = await file.text();
            if (startedSession === session) element('bulk-text').value = text;
        } catch (error) { if (startedSession === session) element('bulk-error').textContent = message(error); }
        event.target.value = '';
    });

    element('task-export').addEventListener('click', () => {
        if (!ready || !user) return;
        const backup = { version: 1, exportedAt: new Date().toISOString(), sections, tasks: tasks.map(({ id, ...task }) => task) };
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `core-tasks-${today()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    element('section-add').addEventListener('click', () => openSection());
    element('section-edit').addEventListener('click', () => openSection(sections.find((section) => section.id === activeSection)));
    element('task-add').addEventListener('click', () => openTask());
    element('task-bulk').addEventListener('click', () => {
        if (!ready || busy || !sections.length) return;
        element('bulk-form').reset();
        element('bulk-error').textContent = '';
        fillSections(element('bulk-section'));
        element('bulk-dialog').showModal();
        element('bulk-text').focus();
    });
    document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => button.closest('dialog').close()));
    document.querySelectorAll('[data-filter]').forEach((button) => button.addEventListener('click', () => {
        filter = button.dataset.filter;
        visibleLimit = 80;
        document.querySelectorAll('[data-filter]').forEach((tab) => tab.setAttribute('aria-pressed', String(tab === button)));
        render();
    }));
    element('task-search').addEventListener('input', () => { visibleLimit = 80; render(); });
    element('task-sort').addEventListener('change', () => { visibleLimit = 80; render(); });
    element('task-more').addEventListener('click', () => { visibleLimit += 80; render(); });
    element('sign-in').addEventListener('click', async () => {
        if (!auth) return;
        element('sign-in').disabled = true;
        try { await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()); }
        catch (error) { element('task-status').textContent = error.code === 'auth/unauthorized-domain' ? 'Authorize this domain in Firebase Authentication to sign in.' : message(error); }
        finally { element('sign-in').disabled = false; }
    });
    element('sign-out').addEventListener('click', async () => {
        try { await auth.signOut(); } catch (error) { element('task-status').textContent = message(error); }
    });

    function onUser(nextUser) {
        session += 1;
        const startedSession = session;
        subscriptions.forEach((unsubscribe) => unsubscribe());
        subscriptions = [];
        user = nextUser;
        sections = [];
        tasks = [];
        sectionsRef = null;
        tasksRef = null;
        ready = false;
        busy = false;
        activeSection = 'all';
        editingTask = null;
        editingSection = null;
        expandedTasks.clear();
        element('task-search').value = '';
        document.querySelectorAll('.task-dialog').forEach((dialog) => { dialog.close(); dialog.querySelector('form').reset(); });
        element('task-workspace').hidden = true;
        element('task-locked').hidden = Boolean(user);
        element('sign-in').hidden = Boolean(user);
        element('sign-out').hidden = !user;
        element('task-account').textContent = user ? user.displayName || user.email || 'Google account' : 'Private workspace';
        element('task-status').textContent = user ? 'Loading your private workspace...' : 'Signed out. Your tasks are not visible.';
        render();
        if (!user) return;
        const owner = database.collection('users').doc(user.uid);
        sectionsRef = owner.collection('taskSections');
        tasksRef = owner.collection('tasks');
        const loaded = new Set();
        let failed = false;
        const watch = (reference, key) => reference.onSnapshot({ includeMetadataChanges: true }, (snapshot) => {
            if (startedSession !== session || failed) return;
            const records = snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
            if (key === 'sections') sections = records.sort((first, second) => first.createdAt - second.createdAt);
            else tasks = records;
            if (!snapshot.metadata.fromCache) loaded.add(key);
            ready = loaded.size === 2;
            element('task-workspace').hidden = !ready;
            if (!busy) element('task-status').textContent = ready ? snapshot.metadata.fromCache ? 'Offline. Reconnect to save changes.' : snapshot.metadata.hasPendingWrites ? 'Saving...' : 'Synced privately to your account' : 'Loading your private workspace. A connection is required.';
            render();
        }, (error) => {
            if (startedSession !== session) return;
            failed = true;
            ready = false;
            sections = [];
            tasks = [];
            element('task-workspace').hidden = true;
            element('task-status').textContent = message(error);
            render();
        });
        subscriptions.push(watch(sectionsRef, 'sections'), watch(tasksRef, 'tasks'));
    }

    try {
        if (!window.firebase?.auth || !window.firebase?.firestore || !window.CORE_FIREBASE_CONFIG) throw new Error('Firebase is unavailable. Check your connection and reload.');
        const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(window.CORE_FIREBASE_CONFIG);
        auth = app.auth();
        database = app.firestore();
        element('sign-in').disabled = false;
        auth.onAuthStateChanged(onUser, (error) => { onUser(null); element('task-status').textContent = message(error); });
    } catch (error) { element('task-status').textContent = message(error); }
    icons();
})();