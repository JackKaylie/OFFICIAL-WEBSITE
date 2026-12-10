const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(backup) {
    const elements = new Map();
    const records = new Map();
    const listeners = new Map();
    let authChange;
    let selectedUser = { uid: 'first', displayName: 'First' };
    let failNextWrite = false;
    let nextId = 0;
    const element = (id) => {
        if (!elements.has(id)) elements.set(id, {
            value: '', hidden: false, disabled: false, open: false, handlers: {},
            addEventListener(type, handler) { this.handlers[type] = handler; },
            close() { this.open = false; }, showModal() { this.open = true; }, focus() {},
            replaceChildren() {}, append() {}, setAttribute() {}
        });
        return elements.get(id);
    };
    const snapshot = (path) => ({
        docs: Array.from(records.entries()).filter(([key]) => key.startsWith(path + '/') && !key.slice(path.length + 1).includes('/'))
            .map(([key, data]) => ({ id: key.slice(path.length + 1), data: () => structuredClone(data) })),
        metadata: { fromCache: false, hasPendingWrites: false }
    });
    const notify = () => listeners.forEach((callbacks, path) => callbacks.forEach((callback) => callback(snapshot(path))));
    const reference = (path) => ({
        path,
        collection(name) { return reference(`${path}/${name}`); },
        doc(id) { return reference(`${path}/${id}`); },
        get: async () => snapshot(path),
        onSnapshot(options, callback) {
            if (!listeners.has(path)) listeners.set(path, new Set());
            listeners.get(path).add(callback);
            queueMicrotask(() => callback(snapshot(path)));
            return () => listeners.get(path).delete(callback);
        }
    });
    const database = {
        collection: (name) => reference(name),
        batch() {
            const operations = [];
            return {
                set: (ref, item) => operations.push(() => records.set(ref.path, structuredClone(item))),
                delete: (ref) => operations.push(() => records.delete(ref.path)),
                async commit() {
                    if (failNextWrite) { failNextWrite = false; throw new Error('Simulated failure'); }
                    operations.forEach((operation) => operation());
                    notify();
                }
            };
        },
        async runTransaction(callback) {
            const operations = [];
            await callback({
                get: async (ref) => ({ exists: records.has(ref.path) }),
                set: (ref, item) => operations.push(() => records.set(ref.path, structuredClone(item)))
            });
            operations.forEach((operation) => operation());
            notify();
        }
    };
    const auth = {
        onAuthStateChanged(callback) { authChange = callback; callback(null); },
        async signInWithPopup() { authChange(selectedUser); },
        async signOut() { authChange(null); }
    };
    const app = { auth: () => auth, firestore: () => database };
    const firebase = { apps: [], initializeApp: () => app, auth: { GoogleAuthProvider: function () {} }, firestore: {} };
    const document = {
        getElementById: element,
        querySelectorAll: () => [],
        body: { classList: { add() {}, remove() {} } }
    };
    const window = { firebase, CORE_FIREBASE_CONFIG: {}, addEventListener() {} };
    const context = { document, window, firebase, localStorage: { getItem: () => backup }, crypto: { randomUUID: () => `new-${++nextId}` }, confirm: () => true, structuredClone, setTimeout, console };
    const source = fs.readFileSync('pages/prompt-manager.js', 'utf8').replace('function render() {', 'function render() { return;');
    vm.runInNewContext(source, context);
    return {
        element, records,
        async fire(id, type = 'click') { await element(id).handlers[type]({ preventDefault() {} }); await new Promise(setImmediate); },
        selectUser(uid) { selectedUser = { uid, displayName: uid }; },
        failWrite() { failNextWrite = true; }
    };
}

test('imports browser records without overwriting existing account records', async () => {
    const backup = JSON.stringify({ prompts: [{ id: 'old', title: 'Local', category: '', content: 'Text', favorite: false, folderId: 'folder' }], folders: [{ id: 'folder', name: 'Local folder', parentId: null }] });
    const app = setup(backup);
    app.records.set('users/first/prompts/old', { id: 'old', title: 'Account', category: '', content: 'Existing', favorite: false, folderId: null });
    await app.fire('prompt-sign-in');
    assert.equal(app.element('import-local').hidden, false);
    await app.fire('import-local');
    assert.equal(app.records.get('users/first/prompts/old').title, 'Account');
    assert.equal(app.records.get('users/first/promptFolders/folder').name, 'Local folder');
    assert.match(app.element('storage-status').textContent, /backup remains unchanged/);
});

test('failed saves can be retried and accounts remain isolated', async () => {
    const app = setup(null);
    await app.fire('prompt-sign-in');
    app.element('folder-name').value = 'Ideas';
    app.failWrite();
    await app.fire('folder-form', 'submit');
    assert.equal(app.element('retry-save').hidden, false);
    assert.equal(app.element('prompt-workspace').inert, true);
    await app.fire('retry-save');
    assert.equal(app.records.get('users/first/promptFolders/new-1').name, 'Ideas');
    assert.equal(app.element('retry-save').hidden, true);
    await app.fire('prompt-sign-out');
    app.selectUser('second');
    await app.fire('prompt-sign-in');
    app.element('folder-name').value = 'Other';
    await app.fire('folder-form', 'submit');
    assert.equal(app.records.get('users/second/promptFolders/new-2').name, 'Other');
    assert.equal(app.records.get('users/first/promptFolders/new-1').name, 'Ideas');
});