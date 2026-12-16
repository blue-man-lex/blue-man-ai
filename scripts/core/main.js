import { activateComprehension, isComprehendLanguages, languagePresentation, polyglotIntegration } from './dialogue-languages.js';
import { registerSettings, MOD_ID } from './settings.js';
import { initializeCredentialSession } from './credentials.js';
import { BlueManDebugger } from './debug.js';
import { BlueManDialog } from '../systems/ui/dialog-window.js';
import { initializeAmbientTalk } from '../systems/ambient-system/ambient-logic.js';
import { AIProviders } from './ai-providers.js';
import { applyCompatibilityFixes } from '../systems/integrations/compatibility.js';
import { initPatrolIntegration } from '../systems/integrations/patrol.js';
import { BlueManFlagHandler } from './flag-handler.js';
import { registerTransport } from './transport.js';
import { gmCommands } from './gm-commands.js';
import { BlueManMarkers } from '../systems/ui/markers.js';
import { BlueManQuestLog } from '../systems/quest-system/quest-log.js';
import { BlueManRewardDialog } from '../systems/quest-system/reward-dialog.js';
import { NoticeBoardConfig, NoticeBoardApp } from '../systems/quest-system/notice-board.js';
import { BlueManSystemManager } from '../systems/adapters/system-manager.js';

Hooks.once('init', () => {
    applyCompatibilityFixes();
    registerSettings();
    BlueManSystemManager.init();
    if (game.release.generation < 13) {
        Hooks.on('renderChatMessage', (_message, html) => attachRewardButtonListener(html));
    }

    // --- ДОБАВЛЕНО: ЗАГРУЗКА ТЕМЫ ---
    const theme = game.settings.get(MOD_ID, "theme");
    const systemId = game.system.id;

    if (theme === "cpr" || (theme === "auto" && systemId === "cyberpunk-red-core")) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.type = "text/css";
        link.href = `modules/${MOD_ID}/styles/style-cpr.css`;
        document.head.appendChild(link);
        console.log("Blue Man AI | Загружена тема: Cyberpunk Red");
    }

    game.keybindings.register(MOD_ID, "interactNpc", {
        name: "Поговорить с NPC / Открыть Доску",
        hint: "Наведите мышь на NPC или Доску и нажмите клавишу.",
        editable: [{ key: "KeyX" }],
        onDown: () => attemptInteractionSmart(),
        restricted: false,
        precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
    });

    console.log(`Blue Man AI | Init complete. ${game.modules.get(MOD_ID)?.version} (${game.blueManAI.adapter.id} adapter ready).`);
});

Hooks.on("updateSetting", (setting, change, options, userId) => {
    if (setting.key === `${MOD_ID}.enablePolyglotIntegration`) refreshDialogueLanguages(null, true);
    if (setting.key === `${MOD_ID}.questData`) {
        for (const app of foundry.applications.instances.values()) {
            if (app instanceof BlueManQuestLog) void app.render();
        }
    }
});

Hooks.on("updateToken", (tokenDoc, change, options, userId) => {
    if (change.flags?.[MOD_ID]?.questLoot !== undefined) {
        const loot = change.flags[MOD_ID].questLoot;
        foundry.applications.instances.forEach(app => {
            if (app instanceof BlueManRewardDialog && app.npcToken?.id === tokenDoc.id) {
                app.updateItems(loot);
            }
        });
    }
});

Hooks.on("updateActor", (actorDoc, change, options, userId) => {
    if (change.flags?.[MOD_ID]?.questLoot !== undefined) {
        const loot = change.flags[MOD_ID].questLoot;
        foundry.applications.instances.forEach(app => {
            if (app instanceof BlueManRewardDialog && app.npcToken?.id === actorDoc.id) {
                app.updateItems(loot);
            }
        });
    }
});

function attachRewardButtonListener(html) {
    const $html = $(html);
    $html.find('.blue-man-open-reward-btn').off('click.blueManReward').on('click.blueManReward', (ev) => {
        ev.preventDefault();
        const btn = ev.currentTarget;
        const tokenId = btn.dataset.tokenId;
        const actorId = btn.dataset.actorId;

        if (tokenId) {
            const token = canvas.tokens?.get(tokenId);
            if (token) {
                new BlueManRewardDialog(token).render({ force: true });
            } else {
                for (const scene of game.scenes) {
                    const tDoc = scene.tokens.get(tokenId);
                    if (tDoc) {
                        new BlueManRewardDialog({ id: tDoc.id, document: tDoc, actor: tDoc.actor }).render({ force: true });
                        return;
                    }
                }
            }
        } else if (actorId) {
            const actor = game.actors.get(actorId);
            if (actor) {
                const tempToken = { id: actor.id, document: actor, actor: actor };
                new BlueManRewardDialog(tempToken, true).render({ force: true });
            }
        }
    });
}

Hooks.on("renderChatMessageHTML", (message, html) => {
    const flags = message.flags?.[MOD_ID];
    if (flags && (
        flags.action === "aiRequest" ||
        flags.action === "forceOpen" ||
        flags.action === "set" ||
        flags.action === "unset" ||
        flags.action === "changeReputation" ||
        flags.action === "transferItem" ||
        flags.action === "stealItem" ||
        flags.action === "triggerAlarm" ||
        flags.action === "showQuestOffer" ||
        flags.action === "acceptQuest" ||
        flags.action === "openRewardWindow" ||
        flags.action === "openBoardRewardWindow" ||
        flags.action === "claimReward" ||
        flags.action === "showBubble" || // [NEW] Скрываем бабл-команду
        flags.action === "distributeBoardRewards" // [NEW] ДОБАВИТЬ ЭТО
    )) {
        if (html instanceof HTMLElement) {
            html.style.display = "none";
        }
        return false;
    }

    attachRewardButtonListener(html);
});

Hooks.once('ready', async () => {
    await initializeCredentialSession();
    initPatrolIntegration();
    initializeAmbientTalk(); // ✅ Возвращаем - работает с условиями, не спамит AI
    BlueManMarkers.init();
    Hooks.on('canvasReady', makeBoardsInteractive);

});

async function showBubble({ sceneId, tokenId, text, emote, language, languageSalt, pan = false }) {
    if (!canvas.ready || canvas.scene?.id !== sceneId || !canvas.hud?.bubbles || !text?.trim()) return false;
    const token = canvas.tokens.get(tokenId);
    if (!token || (token.document.hidden && !game.user.isGM)) return false;
    const listener = canvas.tokens.controlled.find(candidate => candidate.actor?.isOwner)?.actor ?? game.user.character;
    const presentation = languagePresentation({ text, language, languageSalt }, listener);
    const content = document.createElement('span');
    content.textContent = presentation.text;
    const bubble = await canvas.hud.bubbles.say(token, content.innerHTML, {
        cssClasses: emote ? ['emote'] : [],
        pan,
        requireVisible: true
    });
    const element = bubble instanceof HTMLElement ? bubble : bubble?.[0];
    if (element && presentation.runeFont) element.style.fontFamily = presentation.runeFont;
    return Boolean(bubble);
}

registerTransport(gmCommands, {
    showBubble,

    forceOpen({ sceneId, npcTokenId, playerTokenId, greetingText, patrolId }) {
        if (canvas.scene?.id !== sceneId) return false;
        const npc = canvas.tokens.get(npcTokenId);
        const player = canvas.tokens.get(playerTokenId);
        if (!npc || !player?.actor?.testUserPermission(game.user, 'OWNER')) return false;
        const dialog = new BlueManDialog(npc, player);
        dialog.greeting = { speaker: npc.name, text: greetingText };
        dialog.patrolId = patrolId;
        void dialog.render({ force: true });
        return true;
    },

    showQuestOffer({ sceneId, tokenId, questName, sourceName, questUuid }) {
        if (canvas.scene?.id !== sceneId) return false;
        const content = document.createElement('div');
        content.textContent = `${sourceName} предлагает задание «${questName}». Принять его в журнал группы?`;
        const { DialogV2 } = foundry.applications.api;
        void DialogV2.confirm({
            window: { title: 'Предложение задания' },
            classes: ['blue-man-ai-window'],
            content: content.innerHTML,
            rejectClose: false,
            yes: { label: 'Принять' },
            no: { label: 'Отказаться' }
        }).then(async accepted => {
            if (accepted && await BlueManFlagHandler.acceptQuest(questUuid, { sceneId, tokenId })) {
                await new BlueManQuestLog().render({ force: true });
            }
        }).catch(console.error);
        return true;
    },

    openRewardWindow({ sceneId, tokenId }) {
        const tokenDoc = game.scenes.get(sceneId)?.tokens.get(tokenId);
        if (!tokenDoc || (tokenDoc.hidden && !game.user.isGM)) return false;
        void new BlueManRewardDialog(tokenDoc.object ?? { id: tokenDoc.id, document: tokenDoc, actor: tokenDoc.actor }).render({ force: true });
        return true;
    },

    openBoardRewardWindow({ actorId }) {
        const actor = game.actors.get(actorId);
        if (!actor?.getFlag(MOD_ID, 'isBoardRewardActor')) return false;
        void new BlueManRewardDialog({ id: actor.id, document: actor, actor }, true).render({ force: true });
        return true;
    }
});

/**
 * Безопасный вызов уведомлений, чтобы избежать ошибок в консоли
 */
function safeNotify(type, message) {
    if (ui.notifications && ui.notifications.active) {
        ui.notifications[type](message);
    } else {
        console.log(`Blue Man AI | ${type.toUpperCase()}: ${message}`);
        // Пробуем еще раз через небольшую паузу
        setTimeout(() => {
            if (ui.notifications && ui.notifications.active) ui.notifications[type](message);
        }, 500);
    }
}

function attemptInteractionSmart() {
    // 1. ПРОВЕРКА ПОД КУРСОРОМ (Canvas)
    const mousePos = canvas.mousePosition;

    // Ищем тайл под курсором (Доска объявлений)
    const hoveredTile = canvas.tiles.placeables.find(t => t.bounds.contains(mousePos.x, mousePos.y));
    if (hoveredTile) {
        const flags = hoveredTile.document.getFlag(MOD_ID, 'board');
        if (flags && flags.boardFolderUuid) {
            new NoticeBoardApp(hoveredTile.document).render({ force: true });
            return;
        }
    }

    // 2. СТАНДАРТНАЯ ЛОГИКА NPC
    let potentialPlayer = null;
    let potentialNpc = null;

    // Ищем игрока
    if (canvas.tokens.controlled.length > 0) {
        potentialPlayer = canvas.tokens.controlled.find(t => t.actor?.hasPlayerOwner) || canvas.tokens.controlled[0];
    } else if (game.user.character) {
        potentialPlayer = canvas.tokens.placeables.find(t => t.actor?.id === game.user.character.id);
    }

    // Ищем NPC под курсором
    if (canvas.tokens.hover) {
        const actor = canvas.tokens.hover.actor;
        if (actor) {
            const isPc = actor.hasPlayerOwner;
            // ГМ может говорить со всеми, игрок только с NPC
            if (game.user.isGM || !isPc) {
                potentialNpc = canvas.tokens.hover;
            }
        }
    }

    if (!potentialPlayer) {
        safeNotify("warn", "Не найден ваш персонаж на сцене.");
        return;
    }
    if (!potentialNpc) {
        safeNotify("warn", "Выберите NPC для разговора или наведите на доску.");
        return;
    }

    new BlueManDialog(potentialNpc, potentialPlayer).render({ force: true });
}

function initiateChatFromHUD(npcToken) {
    const targets = Array.from(game.user.targets);
    let playerToken = targets[0] || canvas.tokens.controlled[0];

    if (!playerToken) {
        const userChar = game.user.character;
        if (userChar) {
            playerToken = canvas.tokens.placeables.find(t => t.actor?.id === userChar.id);
        }
    }

    if (!playerToken && !game.user.isGM) {
        return ui.notifications.warn("Выберите своего персонажа!");
    }

    // Защита от общения с игроками
    if (!game.user.isGM && npcToken.actor?.hasPlayerOwner) {
        return ui.notifications.warn("Вы не можете использовать ИИ для разговора с другими игроками.");
    }

    new BlueManDialog(npcToken, playerToken ?? npcToken).render({ force: true });
}

Hooks.on('renderTokenHUD', (app, html, data) => {
    const token = app.object;
    if (!token?.actor) return;

    const $html = $(html);
    const $colLeft = $html.find('.col.left');

    if (!$colLeft.length) {
        console.warn("Blue Man AI | HUD Error: .col.left not found!");
        return;
    }

    if (token.actor.type === "npc" || token.actor.type === "mook") {
        if ($colLeft.find('.blue-man-chat-btn').length) return;

        const chatBtn = $(`
            <div class="control-icon blue-man-chat-btn" title="Поговорить с NPC (Blue Man AI)" style="cursor: pointer;">
                <i class="fas fa-comment-dots" style="color:#6fbff9"></i>
            </div>
        `);

        chatBtn.click((ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            initiateChatFromHUD(token);
        });

        // APPEND = BOTTOM
        $colLeft.append(chatBtn);
    }

    if (token.actor.type === "character") {
        if ($colLeft.find('.blue-man-quest-btn').length) return;

        const questBtn = $(`
            <div class="control-icon blue-man-quest-btn" title="Журнал Заданий Группы" style="cursor: pointer;">
                <i class="fas fa-scroll" style="color:#f1c40f"></i>
            </div>
        `);

        questBtn.click((ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            new BlueManQuestLog().render({ force: true });
        });

        // APPEND = BOTTOM
        $colLeft.append(questBtn);
    }
});

Hooks.on('renderTileHUD', (app, html, data) => {
    if (!game.user.isGM) return;

    const tileDocument = app.object.document;
    const $html = $(html);
    const $colRight = $html.find('.col.right');

    if (!$colRight.length) {
        console.warn("Blue Man AI | Tile HUD Error: .col.right not found!");
        return;
    }

    // Проверяем, нет ли уже кнопки
    if ($colRight.find('.blue-man-notice-board-btn').length) return;

    const noticeBoardBtn = $(`
        <div class="control-icon blue-man-notice-board-btn" title="Настроить Доску Объявлений" style="cursor: pointer;">
            <i class="fas fa-clipboard-list" style="color:#3498db;"></i>
        </div>
    `);

    noticeBoardBtn.click((ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        new NoticeBoardConfig(tileDocument).render({ force: true });
    });

    $colRight.append(noticeBoardBtn);
});


Hooks.on('updateToken', (tokenDocument, change, options, userId) => {
    const flags = change.flags?.[MOD_ID];
    if (flags) {
        const entry = flags.chatHistory?.at(-1);
        if (flags.sceneSpeech?.id && entry && !entry.isWhisper && (!tokenDocument.hidden || game.user.isGM)) {
            const speech = tokenDocument.getFlag(MOD_ID, 'sceneSpeech');
            void showBubble({ ...entry, sceneId: tokenDocument.parent?.id, ...speech })
                .catch(error => console.warn('Blue Man AI | Не удалось показать реплику на сцене.', error));
        }
        foundry.applications.instances.forEach(app => {
            if (app instanceof BlueManDialog && app.npcToken.id === tokenDocument.id) {
                void app.render();
            }
        });
    }

    if (foundry.utils.hasProperty(change, "flags.item-piles.data.merchant")) {
        Object.values(ui.windows).forEach(app => {
            const appTokenId = app?.token?.id || app?.object?.id || app?.options?.token?.id;
            if (appTokenId === tokenDocument.id) {
                if (app.constructor.name === "MerchantApp" || app.id.includes("item-pile")) {
                    console.log(`Blue Man AI v0.5.9 | Удалены модели 1.5 поколения, обновлены рабочие модели`);
                    app.close().then(() => {
                        setTimeout(() => {
                            if (game.itempiles.API) {
                                game.itempiles.API.renderItemPileInterface(tokenDocument);
                            }
                        }, 100);
                    });
                }
            }
        });
    }
});

Hooks.on('updateActor', (actor, change, options, userId) => {
    if (change.flags?.["item-piles"]?.data?.merchant) {
        Object.values(ui.windows).forEach(app => {
            if ((app.actor && app.actor.id === actor.id) || (app.object && app.object.id === actor.id)) {
                if (app.constructor.name === "MerchantApp") {
                    console.log("Blue Man AI | Detected Actor price change. Refreshing Test Tube...");
                    app.close().then(() => {
                        setTimeout(() => {
                            if (game.itempiles.API) {
                                const token = actor.getActiveTokens()[0];
                                if (token) game.itempiles.API.renderItemPileInterface(token.document);
                            }
                        }, 100);
                    });
                }
            }
        });
    }
});
function handleBoardClick(event) {
    if (event.data.button !== 0) return; // Только левый клик
    const tile = event.currentTarget;
    if (tile && tile.document) {
        new NoticeBoardApp(tile.document).render({ force: true });
    }
}

function makeBoardsInteractive() {
    if (!canvas.tiles?.placeables) return;
    for (let tile of canvas.tiles.placeables) {
        const flags = tile.document.getFlag(MOD_ID, 'board');
        if (flags && flags.boardFolderUuid) {
            tile.eventMode = 'static'; // PIXI v7: делает объект интерактивным
            tile.cursor = 'pointer';
            tile.off('pointerdown', handleBoardClick); // Защита от дублей
            tile.on('pointerdown', handleBoardClick);
        } else {
            tile.off('pointerdown', handleBoardClick);
            // Не меняем eventMode обратно, чтобы не сломать другие модули (например MATT)
        }
    }
}

Hooks.on('updateTile', (tileDocument, change) => {
    if (change.flags?.[MOD_ID]?.board !== undefined) {
        makeBoardsInteractive();
    }
});

Hooks.on('dnd5e.postUseActivity', (activity, _config, results) => {
    if (!results || !isComprehendLanguages(activity.item)) return;
    void activateComprehension(activity.item).catch(() =>
        ui.notifications.warn('Blue Man AI: не удалось применить эффект «Понимание языков».'));
});

function refreshDialogueLanguages(actor, force = false) {
    if (!force && !polyglotIntegration()) return;
    for (const app of foundry.applications.instances.values()) {
        if (app instanceof BlueManDialog && (!actor || app.playerToken?.actor?.uuid === actor.uuid)) void app.render();
    }
}

for (const hook of ['createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) {
    Hooks.on(hook, effect => {
        if (effect.parent?.documentName === 'Actor') refreshDialogueLanguages(effect.parent);
    });
}
Hooks.on('updateActor', (actor, change) => {
    if (foundry.utils.hasProperty(change, 'system.traits.languages')) refreshDialogueLanguages(actor);
});
Hooks.on('updateWorldTime', () => refreshDialogueLanguages());
