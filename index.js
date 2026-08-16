(function () {
    'use strict';

    const MODULE_NAME = 'st-group-respond-manager';
    const LEGACY_MODULE_NAME = 'st-breathing-idle';
    const GLOBAL_KEY = '__stGroupRespondManagerInstance';
    const SETTINGS_STORAGE_KEY = `${MODULE_NAME}_settings`;
    const LEGACY_SETTINGS_STORAGE_KEY = `${LEGACY_MODULE_NAME}_settings`;
    const SETTINGS_UI_ID = 'stgrm_settings_container';
    const GROUP_POPOUT_ID = 'groupMemberListPopout';
    const GROUP_POPOUT_ENHANCED_CLASS = 'stgrm-group-popout-enhanced';
    const GROUP_POPOUT_COLLAPSED_CLASS = 'stgrm-group-popout-collapsed';
    const SETTINGS_MOUNT_CHECK_MS = 1500;
    const REPLY_DEBOUNCE_MS = 450;
    const VALID_DIRECTIONS = new Set(['down', 'up']);
    const VALID_QUICK_MENU_DESIGNS = new Set(['banner', 'portrait', 'names']);

    if (window[GLOBAL_KEY]) {
        console.debug(`[${MODULE_NAME}] Already initialized, skipping duplicate load.`);
        return;
    }

    const DEFAULT_SETTINGS = Object.freeze({
        groupPopoutCollapsible: true,
        groupPopoutCollapsed: false,
        groupPopoutDirection: 'down',
        groupPopoutClickless: false,
        quickMenuEnabled: false,
        quickMenuDesign: 'banner',
        orderClickEnabled: false,
    });

    const SETTINGS = { ...DEFAULT_SETTINGS };
    let extensionSettingsRef = null;
    let saveSettingsFn = null;
    let settingsMountTimer = null;

    function normalizeSettings(raw) {
        const source = raw && typeof raw === 'object' ? raw : {};
        const direction = String(source.groupPopoutDirection ?? DEFAULT_SETTINGS.groupPopoutDirection);
        const quickMenuDesign = String(source.quickMenuDesign ?? DEFAULT_SETTINGS.quickMenuDesign);

        return {
            groupPopoutCollapsible: source.groupPopoutCollapsible === undefined
                ? DEFAULT_SETTINGS.groupPopoutCollapsible
                : Boolean(source.groupPopoutCollapsible),
            groupPopoutCollapsed: source.groupPopoutCollapsed === undefined
                ? DEFAULT_SETTINGS.groupPopoutCollapsed
                : Boolean(source.groupPopoutCollapsed),
            groupPopoutDirection: VALID_DIRECTIONS.has(direction)
                ? direction
                : DEFAULT_SETTINGS.groupPopoutDirection,
            groupPopoutClickless: source.groupPopoutClickless === undefined
                ? DEFAULT_SETTINGS.groupPopoutClickless
                : Boolean(source.groupPopoutClickless),
            quickMenuEnabled: source.quickMenuEnabled === undefined
                ? DEFAULT_SETTINGS.quickMenuEnabled
                : Boolean(source.quickMenuEnabled),
            quickMenuDesign: VALID_QUICK_MENU_DESIGNS.has(quickMenuDesign)
                ? quickMenuDesign
                : DEFAULT_SETTINGS.quickMenuDesign,
            orderClickEnabled: source.orderClickEnabled === undefined
                ? DEFAULT_SETTINGS.orderClickEnabled
                : Boolean(source.orderClickEnabled),
        };
    }

    function getContextSafe() {
        try {
            return window.SillyTavern?.getContext?.() ?? null;
        } catch {
            return null;
        }
    }

    function readLocalSettings(key) {
        try {
            const raw = window.localStorage.getItem(key);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : null;
        } catch {
            return null;
        }
    }

    function writeLocalSettings() {
        try {
            window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(SETTINGS));
        } catch {
            // SillyTavern settings remain the primary persistence path.
        }
    }

    function getLegacySettings(context) {
        const legacy = context?.extensionSettings?.[LEGACY_MODULE_NAME]
            ?? readLocalSettings(LEGACY_SETTINGS_STORAGE_KEY);
        if (!legacy || typeof legacy !== 'object') return null;

        const migrated = {};
        for (const key of ['groupPopoutCollapsible', 'groupPopoutCollapsed']) {
            if (typeof legacy[key] === 'boolean') migrated[key] = legacy[key];
        }
        return Object.keys(migrated).length ? migrated : null;
    }

    function loadPersistedSettings() {
        const context = getContextSafe();
        if (context?.extensionSettings && typeof context.extensionSettings === 'object') {
            const existing = context.extensionSettings[MODULE_NAME];
            if (!existing || typeof existing !== 'object') {
                context.extensionSettings[MODULE_NAME] = getLegacySettings(context) ?? {};
            }

            extensionSettingsRef = context.extensionSettings[MODULE_NAME];
            saveSettingsFn = typeof context.saveSettingsDebounced === 'function'
                ? context.saveSettingsDebounced.bind(context)
                : null;

            const normalized = normalizeSettings(extensionSettingsRef);
            Object.assign(extensionSettingsRef, normalized);
            Object.assign(SETTINGS, normalized);
            if (saveSettingsFn) saveSettingsFn();
            return;
        }

        const existing = readLocalSettings(SETTINGS_STORAGE_KEY);
        Object.assign(SETTINGS, normalizeSettings(existing ?? getLegacySettings(null)));
        writeLocalSettings();
    }

    function persistSettings() {
        const normalized = normalizeSettings(SETTINGS);
        Object.assign(SETTINGS, normalized);

        if (extensionSettingsRef) {
            Object.assign(extensionSettingsRef, normalized);
            if (saveSettingsFn) saveSettingsFn();
        } else {
            writeLocalSettings();
        }
    }

    function notify(message, type = 'info') {
        const toaster = window.toastr;
        if (toaster && typeof toaster[type] === 'function') {
            toaster[type](message, 'ST Group Respond Manager');
        }
    }

    class GroupRespondController {
        constructor() {
            this.observer = null;
            this.started = false;
            this.refreshFrame = null;
            this.replyPromise = null;
            this.lastReplyAt = 0;
            this.pointerStarts = new WeakMap();
            this.suppressSpriteClick = new WeakSet();
            this.supportsHover = window.matchMedia?.('(hover: hover)')?.matches ?? true;

            this.onGroupNameInput = this.onGroupNameInput.bind(this);
            this.onDocumentClick = this.onDocumentClick.bind(this);
            this.onDocumentKeyDown = this.onDocumentKeyDown.bind(this);
            this.onPointerDown = this.onPointerDown.bind(this);
            this.onPointerUp = this.onPointerUp.bind(this);
            this.onPopoutPointerEnter = this.onPopoutPointerEnter.bind(this);
            this.onPopoutPointerLeave = this.onPopoutPointerLeave.bind(this);
        }

        start() {
            if (this.started) return;
            this.started = true;
            this.reconfigure();

            if (document.body instanceof HTMLBodyElement) {
                this.observer = new MutationObserver((mutations) => {
                    if (this.shouldRefreshForMutations(mutations)) this.scheduleRefresh();
                });
                this.observer.observe(document.body, { childList: true, subtree: true });
            }

            document.addEventListener('input', this.onGroupNameInput, true);
            document.addEventListener('change', this.onGroupNameInput, true);
            document.addEventListener('click', this.onDocumentClick, true);
            document.addEventListener('keydown', this.onDocumentKeyDown, true);
            document.addEventListener('pointerdown', this.onPointerDown, true);
            document.addEventListener('pointerup', this.onPointerUp, true);
        }

        stop() {
            if (!this.started) return;
            this.started = false;
            this.observer?.disconnect();
            this.observer = null;
            if (this.refreshFrame !== null) window.cancelAnimationFrame(this.refreshFrame);
            this.refreshFrame = null;

            document.removeEventListener('input', this.onGroupNameInput, true);
            document.removeEventListener('change', this.onGroupNameInput, true);
            document.removeEventListener('click', this.onDocumentClick, true);
            document.removeEventListener('keydown', this.onDocumentKeyDown, true);
            document.removeEventListener('pointerdown', this.onPointerDown, true);
            document.removeEventListener('pointerup', this.onPointerUp, true);

            const popout = document.getElementById(GROUP_POPOUT_ID);
            if (popout instanceof HTMLElement) {
                this.removeCollapsibleEnhancement(popout);
                this.removeQuickMenuEnhancement(popout);
            }
            document.body?.classList.remove('stgrm-order-click-enabled');
        }

        shouldRefreshForMutations(mutations) {
            for (const mutation of mutations) {
                if (mutation.target instanceof Element && mutation.target.closest(`#${GROUP_POPOUT_ID}`)) {
                    return true;
                }
                for (const node of mutation.addedNodes) {
                    if (!(node instanceof Element)) continue;
                    if (node.id === GROUP_POPOUT_ID
                        || node.matches('.group_member')
                        || node.querySelector(`#${GROUP_POPOUT_ID}, .group_member`)) {
                        return true;
                    }
                }
            }
            return false;
        }

        scheduleRefresh() {
            if (this.refreshFrame !== null) return;
            this.refreshFrame = window.requestAnimationFrame(() => {
                this.refreshFrame = null;
                this.reconfigure();
            });
        }

        reconfigure() {
            document.body?.classList.toggle('stgrm-order-click-enabled', SETTINGS.orderClickEnabled);

            const popout = document.getElementById(GROUP_POPOUT_ID);
            if (!(popout instanceof HTMLElement)) return;

            if (SETTINGS.groupPopoutCollapsible) {
                this.enhanceCollapsiblePopout(popout);
            } else {
                this.removeCollapsibleEnhancement(popout);
            }

            if (SETTINGS.quickMenuEnabled) {
                this.enhanceQuickMenu(popout);
            } else {
                this.removeQuickMenuEnhancement(popout);
            }
        }

        getGroupName() {
            const nameInput = document.getElementById('rm_group_chat_name');
            if (nameInput instanceof HTMLInputElement && nameInput.value.trim()) {
                return nameInput.value.trim();
            }

            const context = getContextSafe();
            return String(context?.groups?.find((group) => group.id == context.groupId)?.name ?? '').trim();
        }

        onGroupNameInput(event) {
            if (!(event.target instanceof HTMLInputElement) || event.target.id !== 'rm_group_chat_name') return;
            const popout = document.getElementById(GROUP_POPOUT_ID);
            if (popout instanceof HTMLElement) this.updateTitle(popout);
        }

        updateTitle(popout) {
            const subtitle = popout.querySelector('.stgrm-group-popout-subtitle');
            if (!(subtitle instanceof HTMLElement)) return;

            const groupName = this.getGroupName();
            subtitle.textContent = groupName ? ` · ${groupName}` : '';
            subtitle.hidden = !groupName;
        }

        createPopoutTitle() {
            const title = document.createElement('div');
            title.className = 'stgrm-group-popout-title';

            const groupIcon = document.createElement('i');
            groupIcon.className = 'fa-solid fa-users stgrm-group-popout-title-icon';
            groupIcon.setAttribute('aria-hidden', 'true');

            const titleText = document.createElement('strong');
            titleText.textContent = 'Grupo';

            const subtitle = document.createElement('span');
            subtitle.className = 'stgrm-group-popout-subtitle';
            title.append(groupIcon, titleText, subtitle);
            return title;
        }

        createCollapseButton(popout) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'stgrm-group-popout-toggle fa-solid';
            button.addEventListener('mousedown', (event) => event.stopPropagation());
            button.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.setCollapsed(popout, !popout.classList.contains(GROUP_POPOUT_COLLAPSED_CLASS), true);
            });
            return button;
        }

        enhanceCollapsiblePopout(popout) {
            const controlBar = Array.from(popout.children).find((node) => node.classList?.contains('panelControlBar'));
            if (!(controlBar instanceof HTMLElement)) return;

            if (!popout.classList.contains(GROUP_POPOUT_ENHANCED_CLASS)) {
                const closeButton = controlBar.querySelector('#groupMemberListPopoutClose');
                controlBar.insertBefore(this.createPopoutTitle(), controlBar.firstChild);
                controlBar.insertBefore(this.createCollapseButton(popout), closeButton ?? null);
                controlBar.classList.add('stgrm-group-popout-bar');
                popout.classList.add(GROUP_POPOUT_ENHANCED_CLASS);
                popout.addEventListener('pointerenter', this.onPopoutPointerEnter);
                popout.addEventListener('pointerleave', this.onPopoutPointerLeave);
            }

            popout.classList.toggle('stgrm-direction-up', SETTINGS.groupPopoutDirection === 'up');
            popout.classList.toggle('stgrm-direction-down', SETTINGS.groupPopoutDirection === 'down');
            popout.classList.toggle('stgrm-clickless', SETTINGS.groupPopoutClickless);
            this.placeControlBar(popout, controlBar);
            this.updateTitle(popout);

            const collapsed = SETTINGS.groupPopoutClickless && this.supportsHover
                ? !popout.matches(':hover')
                : SETTINGS.groupPopoutCollapsed;
            this.setCollapsed(popout, collapsed, false);
        }

        placeControlBar(popout, controlBar) {
            if (SETTINGS.groupPopoutDirection === 'up') {
                if (popout.lastElementChild !== controlBar) popout.appendChild(controlBar);
            } else if (popout.firstElementChild !== controlBar) {
                popout.insertBefore(controlBar, popout.firstElementChild);
            }
        }

        onPopoutPointerEnter(event) {
            if (!SETTINGS.groupPopoutCollapsible || !SETTINGS.groupPopoutClickless || !this.supportsHover) return;
            if (event.currentTarget instanceof HTMLElement) this.setCollapsed(event.currentTarget, false, false);
        }

        onPopoutPointerLeave(event) {
            if (!SETTINGS.groupPopoutCollapsible || !SETTINGS.groupPopoutClickless || !this.supportsHover) return;
            if (event.currentTarget instanceof HTMLElement) this.setCollapsed(event.currentTarget, true, false);
        }

        setCollapsed(popout, collapsed, shouldPersist) {
            const wasCollapsed = popout.classList.contains(GROUP_POPOUT_COLLAPSED_CLASS);
            const anchorBottom = SETTINGS.groupPopoutDirection === 'up' && wasCollapsed !== collapsed
                ? popout.getBoundingClientRect().bottom
                : null;
            popout.classList.toggle(GROUP_POPOUT_COLLAPSED_CLASS, collapsed);

            // In upward mode the bar is the anchor: resizing must grow above it, not push it down.
            if (anchorBottom !== null) {
                const newBottom = popout.getBoundingClientRect().bottom;
                const delta = anchorBottom - newBottom;
                const computedTop = Number.parseFloat(window.getComputedStyle(popout).top);
                if (Math.abs(delta) > 0.5 && Number.isFinite(computedTop)) {
                    popout.style.top = `${computedTop + delta}px`;
                }
            }

            const toggle = popout.querySelector('.stgrm-group-popout-toggle');
            if (toggle instanceof HTMLButtonElement) {
                const expandDown = SETTINGS.groupPopoutDirection === 'down';
                const collapsedIcon = expandDown ? 'fa-chevron-down' : 'fa-chevron-up';
                const expandedIcon = expandDown ? 'fa-chevron-up' : 'fa-chevron-down';
                toggle.classList.remove('fa-chevron-down', 'fa-chevron-up');
                toggle.classList.add(collapsed ? collapsedIcon : expandedIcon);
                toggle.setAttribute('aria-expanded', String(!collapsed));
                toggle.setAttribute('aria-label', collapsed ? 'Desplegar miembros del grupo' : 'Plegar miembros del grupo');
                toggle.title = collapsed ? 'Desplegar miembros del grupo' : 'Plegar miembros del grupo';
            }

            if (shouldPersist && SETTINGS.groupPopoutCollapsed !== collapsed) {
                SETTINGS.groupPopoutCollapsed = collapsed;
                persistSettings();
            }
        }

        removeCollapsibleEnhancement(popout) {
            if (!popout.classList.contains(GROUP_POPOUT_ENHANCED_CLASS)) return;
            const controlBar = popout.querySelector(':scope > .stgrm-group-popout-bar');
            if (controlBar instanceof HTMLElement) {
                controlBar.classList.remove('stgrm-group-popout-bar');
                controlBar.querySelector('.stgrm-group-popout-title')?.remove();
                controlBar.querySelector('.stgrm-group-popout-toggle')?.remove();
                if (popout.firstElementChild !== controlBar) popout.insertBefore(controlBar, popout.firstElementChild);
            }
            popout.removeEventListener('pointerenter', this.onPopoutPointerEnter);
            popout.removeEventListener('pointerleave', this.onPopoutPointerLeave);
            popout.classList.remove(
                GROUP_POPOUT_ENHANCED_CLASS,
                GROUP_POPOUT_COLLAPSED_CLASS,
                'stgrm-direction-up',
                'stgrm-direction-down',
                'stgrm-clickless',
            );
        }

        enhanceQuickMenu(popout) {
            popout.classList.add('stgrm-quick-menu');
            for (const design of VALID_QUICK_MENU_DESIGNS) {
                popout.classList.toggle(`stgrm-design-${design}`, SETTINGS.quickMenuDesign === design);
            }

            for (const row of popout.querySelectorAll('.group_member')) {
                if (!(row instanceof HTMLElement)) continue;
                row.classList.add('stgrm-member-row');
                row.removeAttribute('role');
                row.removeAttribute('tabindex');
                row.removeAttribute('aria-label');

                const name = row.querySelector('.ch_name');
                if (name instanceof HTMLElement) {
                    name.removeAttribute('role');
                    name.removeAttribute('tabindex');
                    name.removeAttribute('aria-label');
                }

                if (SETTINGS.quickMenuDesign === 'portrait') {
                    row.setAttribute('role', 'button');
                    row.tabIndex = 0;
                    row.setAttribute('aria-label', `Pedir respuesta de ${name?.textContent?.trim() || 'personaje'}`);
                } else if (SETTINGS.quickMenuDesign === 'names' && name instanceof HTMLElement) {
                    name.setAttribute('role', 'button');
                    name.tabIndex = 0;
                    name.setAttribute('aria-label', `Pedir respuesta de ${name.textContent?.trim() || 'personaje'}`);
                }

                for (const action of row.querySelectorAll('[data-action="speak"], [data-action="enable"], [data-action="disable"]')) {
                    if (!(action instanceof HTMLElement)) continue;
                    action.setAttribute('role', 'button');
                    action.tabIndex = 0;
                    const actionName = action.dataset.action === 'speak'
                        ? 'Pedir respuesta'
                        : action.dataset.action === 'enable' ? 'Activar respuestas automáticas' : 'Silenciar respuestas automáticas';
                    action.setAttribute('aria-label', `${actionName}: ${name?.textContent?.trim() || 'personaje'}`);
                }
            }
        }

        removeQuickMenuEnhancement(popout) {
            popout.classList.remove('stgrm-quick-menu');
            for (const design of VALID_QUICK_MENU_DESIGNS) popout.classList.remove(`stgrm-design-${design}`);
            for (const row of popout.querySelectorAll('.stgrm-member-row')) {
                row.classList.remove('stgrm-member-row');
                row.removeAttribute('role');
                row.removeAttribute('tabindex');
                row.removeAttribute('aria-label');
                const name = row.querySelector('.ch_name');
                name?.removeAttribute('role');
                name?.removeAttribute('tabindex');
                name?.removeAttribute('aria-label');
                for (const action of row.querySelectorAll('[data-action]')) {
                    action.removeAttribute('role');
                    action.removeAttribute('tabindex');
                    action.removeAttribute('aria-label');
                }
            }
        }

        getClickableQuickMenuRow(target) {
            if (!SETTINGS.quickMenuEnabled || !(target instanceof Element)) return null;
            const popout = target.closest(`#${GROUP_POPOUT_ID}.stgrm-quick-menu`);
            const row = target.closest('.group_member');
            if (!(popout instanceof HTMLElement) || !(row instanceof HTMLElement)) return null;
            if (target.closest('[data-action], button, a, input, select, textarea')) return null;

            if (SETTINGS.quickMenuDesign === 'portrait') return row;
            if (SETTINGS.quickMenuDesign === 'names' && target.closest('.ch_name')) return row;
            return null;
        }

        getCharacterIdFromRow(row) {
            const chid = Number(row.dataset.chid ?? row.getAttribute('data-chid'));
            return Number.isInteger(chid) && chid >= 0 ? chid : null;
        }

        onDocumentClick(event) {
            if (!(event.target instanceof Element)) return;

            const spriteHolder = event.target.closest('#visual-novel-wrapper .expression-holder[data-avatar]');
            if (SETTINGS.orderClickEnabled && spriteHolder instanceof HTMLElement) {
                if (event.target.closest('.drag-grabber') || this.suppressSpriteClick.has(spriteHolder)) {
                    this.suppressSpriteClick.delete(spriteHolder);
                    return;
                }
                const avatar = spriteHolder.dataset.avatar;
                const context = getContextSafe();
                const characterId = context?.characters?.findIndex((character) => character.avatar === avatar) ?? -1;
                if (characterId >= 0) void this.requestCharacterReply(characterId, 'OrderClick');
                return;
            }

            const row = this.getClickableQuickMenuRow(event.target);
            if (!row) return;
            const characterId = this.getCharacterIdFromRow(row);
            if (characterId !== null) void this.requestCharacterReply(characterId, 'menú rápido');
        }

        onDocumentKeyDown(event) {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            if (!(event.target instanceof Element)) return;

            const action = event.target.closest(`#${GROUP_POPOUT_ID}.stgrm-quick-menu [data-action]`);
            if (action instanceof HTMLElement) {
                event.preventDefault();
                action.click();
                return;
            }

            const row = this.getClickableQuickMenuRow(event.target);
            if (!row) return;
            event.preventDefault();
            const characterId = this.getCharacterIdFromRow(row);
            if (characterId !== null) void this.requestCharacterReply(characterId, 'menú rápido');
        }

        onPointerDown(event) {
            if (!SETTINGS.orderClickEnabled || !(event.target instanceof Element)) return;
            const holder = event.target.closest('#visual-novel-wrapper .expression-holder[data-avatar]');
            if (holder instanceof HTMLElement) {
                this.pointerStarts.set(holder, { x: event.clientX, y: event.clientY });
                this.suppressSpriteClick.delete(holder);
            }
        }

        onPointerUp(event) {
            if (!SETTINGS.orderClickEnabled || !(event.target instanceof Element)) return;
            const holder = event.target.closest('#visual-novel-wrapper .expression-holder[data-avatar]');
            if (!(holder instanceof HTMLElement)) return;
            const start = this.pointerStarts.get(holder);
            this.pointerStarts.delete(holder);
            if (!start) return;
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 7) {
                this.suppressSpriteClick.add(holder);
            }
        }

        async requestCharacterReply(characterId, source) {
            const context = getContextSafe();
            const character = context?.characters?.[characterId];
            const group = context?.groups?.find((candidate) => candidate.id == context.groupId);
            if (!context?.groupId || !character || !group?.members?.includes(character.avatar)) {
                notify('Esta acción solo está disponible para personajes del grupo activo.', 'warning');
                return false;
            }
            if (typeof context.generate !== 'function') {
                notify('La versión actual de SillyTavern no expone el generador de respuestas.', 'error');
                return false;
            }

            const now = Date.now();
            if (this.replyPromise || now - this.lastReplyAt < REPLY_DEBOUNCE_MS) return false;
            this.lastReplyAt = now;

            try {
                console.debug(`[${MODULE_NAME}] ${source}: requesting reply from ${character.name}.`);
                this.replyPromise = Promise.resolve(context.generate('normal', { force_chid: characterId }));
                await this.replyPromise;
                return true;
            } catch (error) {
                console.error(`[${MODULE_NAME}] Could not request a reply.`, error);
                notify(`No se pudo pedir la respuesta de ${character.name}.`, 'error');
                return false;
            } finally {
                this.replyPromise = null;
            }
        }
    }

    function helpIcon(text) {
        return `<i class="fa-solid fa-circle-info stgrm-help" title="${text}"></i>`;
    }

    function createSettingsDrawerElement() {
        const container = document.createElement('div');
        container.id = SETTINGS_UI_ID;
        container.className = 'stgrm-settings';
        container.innerHTML = `
            <div class="inline-drawer">
                <div class="inline-drawer-toggle inline-drawer-header" title="Herramientas para dirigir respuestas en chats grupales">
                    <b>ST Group Respond Manager</b>
                    <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
                </div>
                <div class="inline-drawer-content">
                    <div class="stgrm-section">
                        <div class="stgrm-section-title">Menú desplegable</div>
                        <div class="stgrm-row stgrm-row-check">
                            <input id="stgrm_group_popout_collapsible" type="checkbox" />
                            <label for="stgrm_group_popout_collapsible">Activar menú desplegable</label>
                            ${helpIcon('Añade una cabecera compacta a la ventana flotante de miembros y permite plegarla sin modificar sus controles vanilla.')}
                        </div>
                        <div class="stgrm-dependent" data-depends-on="stgrm_group_popout_collapsible">
                            <label class="stgrm-field" for="stgrm_group_popout_direction">
                                <span>Dirección de apertura</span>
                                <select id="stgrm_group_popout_direction" class="text_pole">
                                    <option value="down">Hacia abajo</option>
                                    <option value="up">Hacia arriba</option>
                                </select>
                            </label>
                            <div class="stgrm-row stgrm-row-check">
                                <input id="stgrm_group_popout_clickless" type="checkbox" />
                                <label for="stgrm_group_popout_clickless">Clickless (abrir al pasar el mouse)</label>
                                ${helpIcon('En equipos con mouse, despliega el menú al poner el puntero encima y lo pliega al retirarlo. En pantallas táctiles conserva el botón.')}
                            </div>
                        </div>
                    </div>

                    <div class="stgrm-section">
                        <div class="stgrm-section-title">Menú rápido de respuestas</div>
                        <div class="stgrm-row stgrm-row-check">
                            <input id="stgrm_quick_menu_enabled" type="checkbox" />
                            <label for="stgrm_quick_menu_enabled">Reemplazar lista por menú rápido</label>
                            ${helpIcon('Simplifica cada personaje y conserva las acciones vanilla de responder y silenciar.')}
                        </div>
                        <div class="stgrm-dependent" data-depends-on="stgrm_quick_menu_enabled">
                            <label class="stgrm-field" for="stgrm_quick_menu_design">
                                <span>Diseño</span>
                                <select id="stgrm_quick_menu_design" class="text_pole">
                                    <option value="banner">Tarjeta con imagen y nombre</option>
                                    <option value="portrait">Retratos compactos</option>
                                    <option value="names">Lista de nombres</option>
                                </select>
                            </label>
                            <small class="stgrm-hint">En Retratos se responde pulsando la tarjeta. En Lista de nombres se responde pulsando el nombre.</small>
                        </div>
                    </div>

                    <div class="stgrm-section">
                        <div class="stgrm-section-title">Visual Novel</div>
                        <div class="stgrm-row stgrm-row-check">
                            <input id="stgrm_order_click_enabled" type="checkbox" />
                            <label for="stgrm_order_click_enabled">OrderClick</label>
                            ${helpIcon('En Visual Novel con Character Expressions, pulsa el sprite de un miembro para pedirle una respuesta. Los arrastres no activan respuestas.')}
                        </div>
                    </div>
                    <small class="stgrm-note">Los modos son independientes, se aplican en vivo y usan el generador vanilla de SillyTavern.</small>
                </div>
            </div>
        `;
        return container;
    }

    function updateSettingsUiValues(root) {
        const values = {
            stgrm_group_popout_collapsible: SETTINGS.groupPopoutCollapsible,
            stgrm_group_popout_direction: SETTINGS.groupPopoutDirection,
            stgrm_group_popout_clickless: SETTINGS.groupPopoutClickless,
            stgrm_quick_menu_enabled: SETTINGS.quickMenuEnabled,
            stgrm_quick_menu_design: SETTINGS.quickMenuDesign,
            stgrm_order_click_enabled: SETTINGS.orderClickEnabled,
        };

        for (const [id, value] of Object.entries(values)) {
            const control = root.querySelector(`#${id}`);
            if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = Boolean(value);
            if (control instanceof HTMLSelectElement) control.value = String(value);
        }
        updateSettingsDependencies(root);
    }

    function updateSettingsDependencies(root) {
        for (const group of root.querySelectorAll('[data-depends-on]')) {
            if (!(group instanceof HTMLElement)) continue;
            const checkbox = root.querySelector(`#${group.dataset.dependsOn}`);
            const enabled = checkbox instanceof HTMLInputElement && checkbox.checked;
            group.classList.toggle('stgrm-disabled', !enabled);
            for (const control of group.querySelectorAll('input, select, button')) control.disabled = !enabled;
        }
    }

    function bindSettingsUiEvents(root, controller) {
        const bindings = [
            ['stgrm_group_popout_collapsible', 'groupPopoutCollapsible', 'boolean'],
            ['stgrm_group_popout_direction', 'groupPopoutDirection', 'string'],
            ['stgrm_group_popout_clickless', 'groupPopoutClickless', 'boolean'],
            ['stgrm_quick_menu_enabled', 'quickMenuEnabled', 'boolean'],
            ['stgrm_quick_menu_design', 'quickMenuDesign', 'string'],
            ['stgrm_order_click_enabled', 'orderClickEnabled', 'boolean'],
        ];

        for (const [id, settingKey, type] of bindings) {
            const control = root.querySelector(`#${id}`);
            if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) continue;
            control.addEventListener('input', () => {
                SETTINGS[settingKey] = type === 'boolean' ? control.checked : control.value;
                persistSettings();
                updateSettingsDependencies(root);
                controller.reconfigure();
            });
        }
    }

    function getSettingsMountPoint() {
        const candidates = [
            document.getElementById('extensions_settings2'),
            document.getElementById('extensions_settings'),
            document.querySelector('#extensionsBlock #extensions_settings2'),
            document.querySelector('#extensionsBlock #extensions_settings'),
        ];
        return candidates.find((node) => node instanceof HTMLElement) ?? null;
    }

    function ensureSettingsUiMounted(controller) {
        if (document.getElementById(SETTINGS_UI_ID)) return true;
        const mountPoint = getSettingsMountPoint();
        if (!(mountPoint instanceof HTMLElement)) return false;

        const drawer = createSettingsDrawerElement();
        mountPoint.appendChild(drawer);
        updateSettingsUiValues(drawer);
        bindSettingsUiEvents(drawer, controller);
        return true;
    }

    function mountSettingsUiWithRetry(controller) {
        if (ensureSettingsUiMounted(controller)) return;
        if (settingsMountTimer !== null) return;

        settingsMountTimer = window.setInterval(() => {
            if (ensureSettingsUiMounted(controller)) {
                window.clearInterval(settingsMountTimer);
                settingsMountTimer = null;
            }
        }, SETTINGS_MOUNT_CHECK_MS);
    }

    function init() {
        loadPersistedSettings();
        const controller = new GroupRespondController();
        window[GLOBAL_KEY] = controller;
        controller.start();
        mountSettingsUiWithRetry(controller);
        console.info(`[${MODULE_NAME}] Initialized.`);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
