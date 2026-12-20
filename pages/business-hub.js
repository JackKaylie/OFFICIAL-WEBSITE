(() => {
    const element = (id) => document.getElementById(id);
    const stores = ['Feralis Clothing', 'Feralis Official'];
    let auth;
    let database;
    let user = null;
    let accessDenied = false;
    let threadsRef;
    let agentsRef;
    let pinsRef;
    let threads = [];
    let agents = [];
    let pins = [];
    let subscriptions = [];
    let messageSubscription = null;
    let messages = [];
    let selectedThread = null;
    let session = 0;
    let loaded = new Set();
    let ready = false;
    let busy = false;
    let localCoachReady = false;
    let coachMessages = [];
    let coachBusy = false;
    const OLLAMA_URL = 'http://127.0.0.1:11434';
    const COACH_INSTRUCTIONS = `You are Feralis Coach, a practical, beginner-friendly guide for running Feralis Clothing and Feralis Official, which sell apparel and mousepads. Help the owner produce useful work: draft product copy from supplied facts, choose one concrete next action, plan a small business test, or review an idea. Be direct, use plain English, and keep replies concise. Ask at most one question at a time. When reviewing an idea, use customer demand, money, and operations perspectives; mark assumptions and never invent sales, margin, supplier, or customer data. End with one next action and how to know it is done. You cannot access the store, browse files, publish posts, send messages, spend money, or change records. Never claim an action was completed unless the owner did it in the Workroom.`;
    let activeView = 'overview';

    const $ = element;
    const icon = (name) => {
        const node = document.createElement('i');
        node.dataset.lucide = name;
        node.setAttribute('aria-hidden', 'true');
        return node;
    };
    const icons = () => window.lucide?.createIcons();
    const textNode = (tag, className, text) => {
        const node = document.createElement(tag);
        node.className = className;
        node.textContent = text;
        return node;
    };
    const activeStore = () => $('store-filter').value;
    const visibleItems = (items) => items.filter((item) => activeStore() === 'all' || item.store === activeStore());

    function setStatus(text, isError = false) {
        $('ops-status').textContent = text;
        $('ops-status').dataset.state = isError ? 'error' : 'ok';
    }

    function errorText(error) {
        if (error?.code === 'permission-denied') return 'Workroom access is not ready yet. Publish the latest firestore.rules in Firebase Console, then reload.';
        if (error?.code === 'unavailable') return 'No connection. Reconnect and try again.';
        if (error?.code === 'auth/unauthorized-domain') return 'Authorize this domain in Firebase Authentication to sign in.';
        return error?.message || 'Something went wrong. Please try again.';
    }

    function timestamp(value) {
        if (!value) return '';
        return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
    }

    function selectedItems(items) {
        return visibleItems(items).sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    }

    function renderEmpty(container, symbol, heading, description) {
        container.replaceChildren();
        const panel = document.createElement('div');
        panel.className = 'empty-panel';
        panel.append(icon(symbol), textNode('h2', '', heading), textNode('p', '', description));
        container.append(panel);
    }

    function renderOverview() {
        const currentThreads = selectedItems(threads).filter((thread) => thread.status !== 'archived');
        const currentPins = selectedItems(pins);
        $('nav-thread-count').textContent = String(currentThreads.length);
        $('nav-agent-count').textContent = String(agents.length);
        $('nav-pin-count').textContent = String(currentPins.length);
    }

    function renderCoachMessages() {
        const container = $('coach-messages');
        if (!container) return;
        container.replaceChildren();
        const visibleMessages = coachMessages.length ? coachMessages : [{
            role: 'assistant',
            content: 'I’m your Feralis Coach. Tell me what you’re trying to get done and what you have to work with. I’ll help you choose one clear next step.'
        }];
        visibleMessages.forEach((message) => {
            const bubble = document.createElement('article');
            bubble.className = `coach-message${message.role === 'user' ? ' is-user' : ''}`;
            bubble.append(textNode('strong', '', message.role === 'user' ? 'YOU' : 'FERALIS COACH'));
            bubble.append(textNode('p', '', message.content));
            container.append(bubble);
        });
        if (coachBusy) {
            const pending = document.createElement('article');
            pending.className = 'coach-message is-pending';
            pending.append(textNode('strong', '', 'FERALIS COACH'), textNode('p', '', 'Thinking...'));
            container.append(pending);
        }
        container.scrollTop = container.scrollHeight;
    }

    function setCoachStatus(text, isError = false) {
        $('coach-status').textContent = text;
        $('coach-status').dataset.state = isError ? 'error' : 'ok';
    }

    function updateCoachModelNote() {
        const model = $('coach-model').value;
        $('coach-model-note').textContent = model
            ? `${model} runs locally through Ollama. Chat stays on this computer.`
            : 'No local model selected.';
    }

    function localCoachError(error) {
        if (error instanceof TypeError || /failed to fetch|network/i.test(error?.message || '')) return 'Ollama is not running. Open Ollama and try again.';
        if (/404/.test(error?.message || '')) return 'That model is not installed. In PowerShell, run: ollama pull gemma3:4b';
        return 'The local model could not answer. Try again or choose another installed model.';
    }

    async function loadLocalCoachModels() {
        const select = $('coach-model');
        localCoachReady = false;
        select.disabled = true;
        if (!['localhost', '127.0.0.1'].includes(window.location.hostname)) {
            $('coach-model-note').textContent = 'Local Coach only works when this site is open on this computer through localhost.';
            setCoachStatus('Open the Workroom on this computer to use its local AI model.', true);
            return;
        }
        try {
            const response = await fetch(`${OLLAMA_URL}/api/tags`);
            if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
            const data = await response.json();
            const models = (data.models || []).map((model) => model.name).filter(Boolean).sort((first, second) => first.localeCompare(second));
            select.replaceChildren();
            if (!models.length) {
                const option = document.createElement('option');
                option.value = '';
                option.textContent = 'No models installed';
                select.append(option);
                $('coach-model-note').textContent = 'In PowerShell, run: ollama pull gemma3:4b';
                setCoachStatus('Ollama is running, but no model is installed yet.', true);
                return;
            }
            models.forEach((name) => {
                const option = document.createElement('option');
                option.value = name;
                option.textContent = name;
                select.append(option);
            });
            select.value = models.includes('gemma3:4b') ? 'gemma3:4b' : models[0];
            select.disabled = false;
            localCoachReady = true;
            $('coach-send').disabled = !ready || !user;
            updateCoachModelNote();
            setCoachStatus('Local model ready. Your chat stays on this computer.');
        } catch {
            select.replaceChildren();
            const option = document.createElement('option');
            option.value = '';
            option.textContent = 'Ollama not running';
            select.append(option);
            $('coach-model-note').textContent = 'Open Ollama on this computer, then reload this page.';
            setCoachStatus('Could not reach Ollama at 127.0.0.1:11434.', true);
        }
    }

    async function sendCoachMessage(rawText) {
        const text = rawText.trim();
        if (!text || coachBusy) return;
        if (!ready || !user) {
            setCoachStatus('Sign in to your private Workroom before sending a message.', true);
            return;
        }
        if (!localCoachReady) {
            setCoachStatus('Start Ollama and make sure a local model is installed.', true);
            return;
        }

        if (coachMessages.length >= 12) coachMessages.splice(0, 2);
        coachMessages.push({ role: 'user', content: text });
        $('coach-input').value = '';
        coachBusy = true;
        $('coach-send').disabled = true;
        $('coach-model').disabled = true;
        setCoachStatus('Thinking on your computer...');
        renderCoachMessages();
        const startedSession = session;
        try {
            let history = coachMessages.slice(-12);
            while (history.length > 1 && history.reduce((total, item) => total + item.content.length, 0) > 15000) history.shift();
            if (history[0]?.role === 'assistant') history = history.slice(1);
            const model = $('coach-model').value;
            const payload = {
                model,
                messages: [{ role: 'system', content: COACH_INSTRUCTIONS }, ...history],
                stream: false,
                options: { num_predict: 1200 }
            };
            if (model.startsWith('qwen3')) payload.think = true;
            const response = await fetch(`${OLLAMA_URL}/api/chat`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
            const data = await response.json();
            if (startedSession !== session) return;
            const reply = data.message?.content?.trim();
            if (!reply) throw new Error(data.message?.thinking ? 'The model used its output budget before finishing.' : 'The model returned no final text.');
            coachMessages.push({ role: 'assistant', content: reply });
            setCoachStatus('Reply ready. Your chat stays on this computer.');
        } catch (error) {
            if (startedSession !== session) return;
            coachMessages.push({ role: 'assistant', content: localCoachError(error) });
            setCoachStatus(localCoachError(error), true);
        } finally {
            if (startedSession === session) {
                coachBusy = false;
                $('coach-send').disabled = false;
                $('coach-model').disabled = false;
                renderCoachMessages();
            }
        }
    }

    function renderCompactList(container, items, symbol, emptyTitle, emptyDescription, onClick, title, detail) {
        container.replaceChildren();
        if (!items.length) {
            container.append(textNode('p', 'list-empty', `${emptyTitle}. ${emptyDescription}`));
            return;
        }
        items.forEach((item) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'compact-row';
            const badge = document.createElement('span');
            badge.className = 'compact-icon';
            badge.append(icon(symbol));
            const copy = document.createElement('span');
            copy.className = 'compact-copy';
            copy.append(textNode('strong', '', title(item)), textNode('small', '', detail(item)));
            button.append(badge, copy, icon('chevron-right'));
            button.lastElementChild.className = 'compact-arrow';
            button.addEventListener('click', () => onClick(item));
            container.append(button);
        });
    }

    function renderThreads() {
        const list = $('thread-list');
        const items = selectedItems(threads).filter((thread) => thread.status !== 'archived');
        $('thread-total').textContent = String(items.length);
        list.replaceChildren();
        if (!items.length) list.append(textNode('p', 'list-empty', 'No projects yet. Choose New project to get started.'));
        items.forEach((thread) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.setAttribute('aria-current', String(thread.id === selectedThread));
            button.append(textNode('strong', '', thread.title), textNode('small', '', `${thread.store} · ${timestamp(thread.updatedAt || thread.createdAt)}`));
            button.addEventListener('click', () => selectThread(thread.id));
            list.append(button);
        });
        const thread = threads.find((item) => item.id === selectedThread && item.status !== 'archived');
        $('thread-empty').hidden = Boolean(thread);
        $('thread-content').hidden = !thread;
        if (!thread) return;
        $('thread-store').textContent = thread.store;
        $('thread-title').textContent = thread.title;
        $('thread-summary').textContent = thread.summary || 'Add notes and next steps here.';
        renderMessages();
    }

    function renderMessages() {
        const list = $('message-list');
        list.replaceChildren();
        if (!messages.length) list.append(textNode('p', 'message-empty', 'No notes yet. Add your first note below.'));
        messages.forEach((message) => {
            const bubble = document.createElement('article');
            bubble.className = 'message';
            bubble.append(textNode('p', '', message.text), textNode('time', '', timestamp(message.createdAt)));
            list.append(bubble);
        });
        list.scrollTop = list.scrollHeight;
    }

    function renderAgents() {
        const list = $('agent-list');
        const items = selectedItems(agents);
        list.replaceChildren();
        if (!items.length) {
            renderEmpty(list, 'bot', 'No prompts saved yet', 'Choose New prompt to save instructions you want to reuse.');
            return;
        }
        items.forEach((agent) => {
            const card = document.createElement('article');
            card.className = 'agent-card';
            const heading = document.createElement('div');
            heading.className = 'agent-card-heading';
            heading.append(textNode('h2', '', agent.name));
            const badge = textNode('span', 'agent-badge', 'Saved prompt');
            badge.prepend(icon('file-text'));
            heading.append(badge);
            card.append(heading, textNode('p', 'agent-role', agent.role), textNode('p', 'agent-instructions', agent.instructions));
            const actions = document.createElement('div');
            actions.className = 'agent-actions';
            actions.append(actionButton('copy', 'Copy prompt', () => copyText(agent.instructions, 'Prompt copied.')));
            actions.append(actionButton('trash-2', 'Delete', () => removeRecord(agentsRef.doc(agent.id), 'Prompt deleted.'), true));
            card.append(actions);
            list.append(card);
        });
        icons();
    }

    function renderPins() {
        const list = $('pin-list');
        const items = selectedItems(pins);
        list.replaceChildren();
        if (!items.length) {
            renderEmpty(list, 'image', 'No drafts yet', 'Create a post from your product details.');
            return;
        }
        items.forEach((pin) => {
            const card = document.createElement('article');
            card.className = 'pin-card';
            const heading = document.createElement('div');
            heading.className = 'pin-card-heading';
            heading.append(textNode('h2', '', pin.pinTitle || pin.angle));
            const badge = textNode('span', 'pin-badge', pin.pinTitle ? 'Draft' : 'Idea');
            badge.prepend(icon('file-text'));
            heading.append(badge);
            card.append(heading, textNode('p', 'pin-product', `${pin.product} · ${pin.store}`));
            if (pin.pinDescription) card.append(textNode('p', 'pin-description', pin.pinDescription));
            if (pin.pinHashtags) card.append(textNode('p', 'pin-hashtags', pin.pinHashtags));
            if (pin.keywords) card.append(textNode('p', '', `Search terms: ${pin.keywords}`));
            const destination = document.createElement('a');
            destination.className = 'pin-url';
            destination.href = pin.destination;
            destination.target = '_blank';
            destination.rel = 'noopener noreferrer';
            destination.textContent = pin.destination;
            card.append(destination, textNode('time', '', `Created ${timestamp(pin.createdAt)}`));
            const actions = document.createElement('div');
            actions.className = 'pin-actions';
            actions.append(actionButton('copy', pin.pinTitle ? 'Copy post' : 'Copy prompt', () => copyText(pin.pinTitle ? pinPostText(pin) : pinPrompt(pin), pin.pinTitle ? 'Post copied.' : 'Pinterest prompt copied.')));
            actions.append(actionButton('trash-2', 'Delete', () => removeRecord(pinsRef.doc(pin.id), 'Pinterest idea deleted.'), true));
            card.append(actions);
            list.append(card);
        });
        icons();
    }

    function actionButton(symbol, label, action, danger = false) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `small-button${danger ? ' danger' : ''}`;
        button.append(icon(symbol), document.createTextNode(label));
        button.addEventListener('click', action);
        return button;
    }

    function pinPrompt(pin) {
        return `Write three Pinterest post title and description options for this product.\nProduct: ${pin.product}\nStore: ${pin.store}\nPost idea: ${pin.angle}\nSearch terms: ${pin.keywords || 'Choose relevant search terms.'}\nProduct link: ${pin.destination}\n\nKeep every product claim accurate. Do not invent materials, benefits, or discounts.`;
    }

    function pinPostText(pin) {
        return [pin.pinTitle, pin.pinDescription, pin.pinHashtags].filter(Boolean).join('\n\n');
    }

    function createTemplatePinDraft({ product, details, audience, keywords }) {
        const title = `${product} | Feralis`.slice(0, 100);
        const description = [
            `Meet ${product} from Feralis.`,
            details,
            audience ? `For ${audience}.` : '',
            'Explore the product and see the details at the link.'
        ].filter(Boolean).join(' ').slice(0, 500);
        const tags = keywords.split(/[\n,]+/)
            .map((term) => term.trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32))
            .filter(Boolean);
        const hashtags = [...new Set(['Feralis', ...tags.slice(0, 5)])].map((tag) => `#${tag}`).join(' ');
        return { title, description, hashtags };
    }

    async function createPinDraft({ product, store, details, audience, keywords, destination }) {
        const model = $('coach-model').value;
        if (!localCoachReady || !model) return { ...createTemplatePinDraft({ product, details, audience, keywords }), generatedBy: 'template' };

        try {
            const prompt = `Create Pinterest copy for this product using only the verified details below. Do not infer benefits or add quality, performance, material, comfort, durability, discount, or suitability claims unless the details explicitly say them. Avoid marketing filler such as "premium" or "precision control." If there are few facts, keep the description short. The title may contain only the product name and Feralis. Return only valid JSON with string fields "title", "description", and "hashtags". Keep the title under 100 characters and the description under 500 characters. Hashtags may use only the supplied search phrases plus #Feralis; do not invent other keywords.\n\nProduct: ${product}\nStore: ${store}\nVerified details: ${details}\nAudience: ${audience || 'Not specified'}\nSearch phrases: ${keywords || 'None supplied'}\nProduct link: ${destination}`;
            const payload = {
                model,
                messages: [
                    { role: 'system', content: 'You write concise, factual product copy for Pinterest. Follow the requested JSON format exactly.' },
                    { role: 'user', content: prompt }
                ],
                stream: false,
                format: 'json',
                options: { num_predict: 512 }
            };
            if (model.startsWith('qwen3')) payload.think = true;
            const response = await fetch(`${OLLAMA_URL}/api/chat`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!response.ok) throw new Error('Local model request failed.');
            const result = await response.json();
            const content = result.message?.content || '';
            const firstBrace = content.indexOf('{');
            const lastBrace = content.lastIndexOf('}');
            if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error('Local model returned invalid JSON.');
            const draft = JSON.parse(content.slice(firstBrace, lastBrace + 1));
            if (typeof draft.title !== 'string' || typeof draft.description !== 'string') throw new Error('Local model returned incomplete post copy.');
            const hashtags = Array.isArray(draft.hashtags) ? draft.hashtags.join(' ') : draft.hashtags;
            if (typeof hashtags !== 'string') throw new Error('Local model returned invalid hashtags.');
            return {
                title: draft.title.trim().slice(0, 100) || `${product} | Feralis`.slice(0, 100),
                description: draft.description.trim().slice(0, 500),
                hashtags: hashtags.trim().slice(0, 250) || '#Feralis',
                generatedBy: 'local-ai'
            };
        } catch {
            return { ...createTemplatePinDraft({ product, details, audience, keywords }), generatedBy: 'template' };
        }
    }

    function ideaReviewPrompt(details) {
        return `Review this business idea honestly. Separate facts I provided from assumptions, and do not invent market data or financial numbers.\n\nIdea: ${details.idea}\nStore: ${details.store}\nPossible customer: ${details.customer || 'Not decided yet'}\nWhat I know so far: ${details.facts || 'No research yet'}\n\nGive me three independent reviews:\n1. Customer: Who might buy this, what problem it solves, and what evidence would show real demand?\n2. Money: What costs, pricing, and profit details are missing? Show the questions I need to answer instead of guessing.\n3. Operations: What would be hard about making, sourcing, packing, shipping, or supporting it?\n\nFor each review, name the biggest risk and one inexpensive way to test it. Finish with a clear recommendation: test, change, or pause, plus the single next action I should take this week.`;
    }

    async function copyText(value, success) {
        try {
            await navigator.clipboard.writeText(value);
            $('announcement').textContent = success;
            setStatus(success);
        } catch {
            setStatus('Clipboard access is unavailable in this browser.');
        }
    }

    function render() {
        $('ops-workspace').hidden = !ready;
        $('locked-view').hidden = ready;
        $('locked-title').textContent = accessDenied ? 'This Workroom is private.' : user ? 'Opening your workspace.' : 'Your business, in one place.';
        $('locked-description').textContent = accessDenied ? 'This Google account cannot open this private Workroom. Sign out and use your Feralis owner account.' : user ? 'You are signed in. Opening your private projects, prompts, and Pinterest ideas.' : 'Sign in with your Feralis owner Google account to open your private projects, prompts, and Pinterest ideas.';
        renderOverview();
        renderCoachMessages();
        $('coach-send').disabled = !ready || !user || !localCoachReady || coachBusy;
        $('coach-model').disabled = !localCoachReady || coachBusy;
        renderThreads();
        renderAgents();
        renderPins();
        document.querySelectorAll('[data-write]').forEach((button) => { button.disabled = !ready || busy; });
        icons();
    }

    function setView(view) {
        activeView = view;
        document.querySelectorAll('.ops-view').forEach((panel) => { panel.hidden = panel.id !== `${view}-view`; });
        document.querySelectorAll('.ops-nav [data-view]').forEach((button) => button.setAttribute('aria-current', String(button.dataset.view === view ? 'page' : 'false')));
        window.history.replaceState(null, '', `#${view}`);
        icons();
    }

    function selectThread(id) {
        selectedThread = id;
        messages = [];
        messageSubscription?.();
        messageSubscription = null;
        renderThreads();
        if (!id || !threadsRef) return;
        const startedSession = session;
        messageSubscription = threadsRef.doc(id).collection('messages').orderBy('createdAt', 'desc').limit(100).onSnapshot((snapshot) => {
            if (startedSession !== session || selectedThread !== id) return;
            messages = snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id })).reverse();
            renderMessages();
        }, (error) => { if (startedSession === session) setStatus(errorText(error), true); });
    }

    function showDialog(id, focusId) {
        if (!ready || busy) return;
        const dialog = $(id);
        dialog.querySelector('form').reset();
        dialog.showModal();
        document.body.classList.add('dialog-open');
        if (focusId) $(focusId).focus();
    }

    function closeDialog(dialog) {
        dialog.close();
        if (!document.querySelector('dialog[open]')) document.body.classList.remove('dialog-open');
    }

    async function write(action, success) {
        if (!ready || busy || !user) return false;
        const startedSession = session;
        busy = true;
        document.querySelectorAll('[data-write]').forEach((button) => { button.disabled = true; });
        setStatus('Saving...');
        try {
            await action();
            if (startedSession !== session) return false;
            setStatus(success);
            return true;
        } catch (error) {
            if (startedSession === session) setStatus(errorText(error), true);
            return false;
        } finally {
            if (startedSession === session) {
                busy = false;
                document.querySelectorAll('[data-write]').forEach((button) => { button.disabled = !ready; });
            }
        }
    }

    async function removeRecord(reference, success) {
        if (!window.confirm('Delete this item? This cannot be undone.')) return;
        await write(() => reference.delete(), success);
    }

    function openNewThread() {
        showDialog('thread-dialog', 'thread-name');
        if (activeStore() !== 'all') $('thread-store').value = activeStore();
    }

    function openNewPin() {
        showDialog('pin-dialog', 'pin-product');
        if (activeStore() !== 'all') $('pin-store').value = activeStore();
    }

    function openIdeaReview() {
        showDialog('idea-review-dialog', 'review-idea');
        if (activeStore() !== 'all') $('review-store').value = activeStore();
    }

    document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
    document.querySelectorAll('[data-go]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.go)));
    document.querySelectorAll('[data-action="new-thread"]').forEach((button) => button.addEventListener('click', openNewThread));
    document.querySelectorAll('[data-action="new-agent"]').forEach((button) => button.addEventListener('click', () => showDialog('agent-dialog', 'agent-name')));
    document.querySelectorAll('[data-action="new-pin"]').forEach((button) => button.addEventListener('click', openNewPin));
    document.querySelectorAll('[data-action="plan-post"]').forEach((button) => button.addEventListener('click', openNewPin));
    document.querySelectorAll('[data-action="review-idea"]').forEach((button) => button.addEventListener('click', openIdeaReview));
    document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => closeDialog(button.closest('dialog'))));
    document.querySelectorAll('dialog').forEach((dialog) => dialog.addEventListener('close', () => {
        if (!document.querySelector('dialog[open]')) document.body.classList.remove('dialog-open');
    }));

    $('store-filter').addEventListener('change', () => {
        if (selectedThread && !visibleItems(threads).some((thread) => thread.id === selectedThread)) selectThread(null);
        render();
    });
    $('coach-form').addEventListener('submit', (event) => {
        event.preventDefault();
        sendCoachMessage($('coach-input').value);
    });
    $('coach-input').addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        $('coach-form').requestSubmit();
    });
    $('coach-model').addEventListener('change', updateCoachModelNote);
    document.querySelectorAll('[data-coach-starter]').forEach((button) => button.addEventListener('click', () => {
        $('coach-input').value = button.dataset.coachStarter;
        $('coach-input').focus();
    }));
    $('idea-review-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const details = {
            idea: $('review-idea').value.trim(),
            store: $('review-store').value,
            customer: $('review-customer').value.trim(),
            facts: $('review-facts').value.trim()
        };
        if (!details.idea || !stores.includes(details.store)) return;
        const prompt = ideaReviewPrompt(details);
        let promptCopied = false;
        try {
            await navigator.clipboard.writeText(prompt);
            promptCopied = true;
        } catch { }
        const reference = threadsRef.doc();
        const now = Date.now();
        const summary = `Business idea: ${details.idea}\nPossible customer: ${details.customer || 'Not decided yet'}\nWhat I know: ${details.facts || 'No research yet'}`;
        const saved = await write(() => reference.set({
            title: `Test idea: ${details.idea}`.slice(0, 120),
            store: details.store,
            summary,
            status: 'active',
            createdAt: now,
            updatedAt: now
        }), 'Idea saved as a Project.');
        if (!saved) return;
        closeDialog($('idea-review-dialog'));
        setView('threads');
        selectThread(reference.id);
        if (promptCopied) {
            setStatus('Idea saved. Review prompt copied; paste it into your AI chat.');
        } else {
            setStatus('Idea saved. Clipboard access was blocked, so the review prompt was not copied.', true);
        }
    });
    $('thread-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const title = $('thread-name').value.trim();
        const store = $('thread-store').value;
        const summary = $('thread-description').value.trim();
        if (!title || !stores.includes(store)) return;
        const reference = threadsRef.doc();
        const now = Date.now();
        if (await write(() => reference.set({ title, store, summary, status: 'active', createdAt: now, updatedAt: now }), 'Project saved.')) {
            closeDialog($('thread-dialog'));
            setView('threads');
            selectThread(reference.id);
        }
    });
    $('agent-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const name = $('agent-name').value.trim();
        const role = $('agent-role').value.trim();
        const instructions = $('agent-instructions').value.trim();
        if (!name || !role || !instructions) return;
        const now = Date.now();
        const reference = agentsRef.doc();
        if (await write(() => reference.set({ name, role, instructions, status: 'blueprint', createdAt: now, updatedAt: now }), 'Prompt saved.')) {
            closeDialog($('agent-dialog'));
            setView('agents');
        }
    });
    $('pin-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const product = $('pin-product').value.trim();
        const store = $('pin-store').value;
        const details = $('pin-details').value.trim();
        const audience = $('pin-audience').value.trim();
        const keywords = $('pin-keywords').value.trim();
        const destination = $('pin-url').value.trim();
        if (!product || !details || !stores.includes(store) || !/^https:\/\//i.test(destination)) {
            setStatus('Add the product, its real details, and a link starting with https://.', true);
            return;
        }
        const submitButton = $('pin-form').querySelector('[type="submit"]');
        submitButton.disabled = true;
        setStatus('Writing a draft with your local model...');
        const draft = await createPinDraft({ product, store, details, audience, keywords, destination });
        const now = Date.now();
        const reference = pinsRef.doc();
        const saved = await write(() => reference.set({
            product,
            store,
            angle: draft.title,
            details,
            audience,
            keywords,
            destination,
            pinTitle: draft.title,
            pinDescription: draft.description,
            pinHashtags: draft.hashtags,
            status: 'brief',
            createdAt: now,
            updatedAt: now
        }), draft.generatedBy === 'local-ai' ? 'AI draft saved. Review and copy it from Pinterest.' : 'Template draft saved. Local AI was unavailable; review the template before posting.');
        submitButton.disabled = false;
        if (saved) {
            closeDialog($('pin-dialog'));
            setView('pins');
        }
    });
    $('message-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const text = $('message-input').value.trim();
        if (!text || !selectedThread) return;
        const thread = threads.find((item) => item.id === selectedThread);
        const reference = threadsRef.doc(selectedThread);
        if (await write(() => database.runTransaction(async (transaction) => {
            transaction.set(reference.collection('messages').doc(), { text, author: user.uid, createdAt: Date.now() });
            transaction.update(reference, { updatedAt: Date.now() });
        }), 'Note added.')) {
            $('message-input').value = '';
            if (thread) thread.updatedAt = Date.now();
        }
    });
    $('archive-thread').addEventListener('click', async () => {
        const thread = threads.find((item) => item.id === selectedThread);
        if (!thread || !window.confirm(`Archive “${thread.title}”?`)) return;
        if (await write(() => threadsRef.doc(thread.id).update({ status: 'archived', updatedAt: Date.now() }), 'Thread archived.')) selectThread(null);
    });

    async function signIn() {
        if (!auth) return;
        $('sign-in').disabled = true;
        try { await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()); }
        catch (error) { setStatus(errorText(error), true); }
        finally { $('sign-in').disabled = false; }
    }
    $('sign-in').addEventListener('click', signIn);
    $('sign-out').addEventListener('click', async () => {
        try { await auth.signOut(); } catch (error) { setStatus(errorText(error), true); }
    });

    function handleUser(nextUser) {
        session += 1;
        const startedSession = session;
        subscriptions.forEach((unsubscribe) => unsubscribe());
        messageSubscription?.();
        subscriptions = [];
        messageSubscription = null;
        accessDenied = Boolean(nextUser && nextUser.uid !== window.CORE_DRAWING_ADMIN_UID);
        user = accessDenied ? null : nextUser;
        coachMessages = [];
        coachBusy = false;
        $('coach-input').value = '';
        $('coach-send').disabled = true;
        $('coach-model').disabled = true;
        localCoachReady = false;
        threads = [];
        agents = [];
        pins = [];
        messages = [];
        selectedThread = null;
        loaded = new Set();
        ready = false;
        busy = false;
        threadsRef = null;
        agentsRef = null;
        pinsRef = null;
        document.querySelectorAll('dialog').forEach((dialog) => { if (dialog.open) closeDialog(dialog); dialog.querySelector('form').reset(); });
        $('sign-in').hidden = Boolean(nextUser);
        $('sign-out').hidden = !nextUser;
        $('account-label').textContent = user ? 'Your account' : accessDenied ? 'Access restricted' : 'Not signed in';
        setStatus(accessDenied ? 'This account does not have Workroom access.' : user ? 'Loading your private Feralis workspace...' : 'Sign in to open the private workspace.', accessDenied);
        render();
        if (!user) return;
        loadLocalCoachModels();

        const owner = database.collection('users').doc(user.uid);
        threadsRef = owner.collection('businessThreads');
        agentsRef = owner.collection('businessAgents');
        pinsRef = owner.collection('businessPins');
        let failed = false;
        const watch = (reference, key) => reference.onSnapshot({ includeMetadataChanges: true }, (snapshot) => {
            if (startedSession !== session || failed) return;
            const records = snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
            if (key === 'threads') threads = records;
            if (key === 'agents') agents = records;
            if (key === 'pins') pins = records;
            if (!snapshot.metadata.fromCache) loaded.add(key);
            ready = loaded.size === 3;
            if (ready && selectedThread && !threads.some((thread) => thread.id === selectedThread && thread.status !== 'archived')) selectThread(null);
            if (!busy) setStatus(ready ? snapshot.metadata.hasPendingWrites ? 'Saving changes...' : 'Synced privately to your Google account.' : 'Connecting securely to your workspace...');
            render();
        }, (error) => {
            if (startedSession !== session) return;
            failed = true;
            ready = false;
            threads = [];
            agents = [];
            pins = [];
            setStatus(errorText(error), true);
            render();
        });
        subscriptions.push(watch(threadsRef, 'threads'), watch(agentsRef, 'agents'), watch(pinsRef, 'pins'));
    }

    $('today-label').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date());
    const requestedView = window.location.hash.slice(1);
    if (['overview', 'threads', 'agents', 'pins'].includes(requestedView)) activeView = requestedView;
    setView(activeView);
    updateCoachModelNote();
    try {
        if (!window.firebase?.auth || !window.firebase?.firestore || !window.CORE_FIREBASE_CONFIG) throw new Error('Firebase is unavailable. Check your connection and reload.');
        const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(window.CORE_FIREBASE_CONFIG);
        auth = app.auth();
        database = app.firestore();
        $('sign-in').disabled = false;
        auth.onAuthStateChanged(handleUser, (error) => { handleUser(null); setStatus(errorText(error), true); });
    } catch (error) {
        setStatus(errorText(error), true);
        $('sign-in').disabled = true;
    }
    icons();
})();