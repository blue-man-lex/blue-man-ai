import { DialogV2 } from './applications.js';
import { MOD_ID } from '../../core/settings.js';
import { BlueManFlagHandler, tokenReference } from '../../core/flag-handler.js';
import { requestGM } from '../../core/transport.js';
import { BlueManStealDialog } from './steal-dialog.js'; 
import { BlueManMagicHandler } from './magic-handler.js'; 
import { BlueManSystemManager } from '../adapters/system-manager.js';

export class BlueManButtonHandler {
    
    // --- АТАКА (ИНИЦИАЦИЯ БОЯ) ---
    static async handleAttack(dialog) {
        if (!game.user.isGM) return;

        if (!game.paused) {
            game.togglePause(true, {broadcast: true});
        }

        let combat = game.combat;
        if (!combat || combat.scene.id !== canvas.scene.id) {
            combat = await Combat.create({ scene: canvas.scene.id });
            await combat.activate();
        }

        const npcToken = dialog.npcToken;
        const playerTokens = canvas.tokens.placeables.filter(t => t.actor && t.actor.hasPlayerOwner && !t.document.hidden);

        const combatantsToAdd = [];

        if (!combat.combatants.some(c => c.tokenId === npcToken.id)) {
            combatantsToAdd.push({ 
                tokenId: npcToken.id,
                sceneId: canvas.scene.id,
                actorId: npcToken.actor.id,
                hidden: npcToken.document.hidden
            });
        }

        for (const pt of playerTokens) {
            if (!combat.combatants.some(c => c.tokenId === pt.id)) {
                combatantsToAdd.push({ 
                    tokenId: pt.id,
                    sceneId: canvas.scene.id,
                    actorId: pt.actor.id
                });
            }
        }

        if (combatantsToAdd.length > 0) {
            await combat.createEmbeddedDocuments("Combatant", combatantsToAdd);
            ui.notifications.info(`Бой инициирован! Добавлено участников: ${combatantsToAdd.length}`);
            ui.combat.render(true);
        } else {
            ui.notifications.warn("Все участники уже находятся в бою.");
        }
    }

    // --- ОГРАБЛЕНИЕ (ПРОВЕРКА ВОЗМОЖНОСТИ) ---
    static async handleSteal(dialog) {
        const result = await requestGM('startSteal', {
            ...tokenReference(dialog.npcToken.document), playerTokenId: dialog.playerToken?.id
        });
        if (!result) return;
        if (result.success) {
            await new BlueManStealDialog(dialog.playerToken, dialog.npcToken, result.id).render({ force: true });
        } else {
            ui.notifications.warn(`Вас заметили при попытке приблизиться! (${result.roll} < ${result.dc})`);
        }
    }

    // --- УПРАВЛЕНИЕ КВЕСТАМИ (ГМ) ---
    static async handleOfferQuest(dialog) {
        if (!game.user.isGM) return;
        const questUuid = BlueManFlagHandler.getQuestUuid(dialog.npcToken.document);
        if (!questUuid) return ui.notifications.warn("Нет привязанного квеста.");
        await BlueManFlagHandler.offerQuest(dialog.npcToken.document, questUuid);
        ui.notifications.info("Предложение квеста отправлено игрокам.");
    }

    static async handleQuestConclusion(dialog, result) {
        if (!game.user.isGM) return;
        const questUuid = BlueManFlagHandler.getQuestUuid(dialog.npcToken.document);
        if (!questUuid) return;
        await BlueManFlagHandler.questConclusion(dialog.npcToken.document, questUuid, result);
    }

    // --- СДАТЬ КВЕСТ (Рукопожатие - Старое) ---
    static async handleCompleteQuest(dialog) {
        if (!game.user.isGM) return; 

        await BlueManFlagHandler.changeReputation(dialog.npcToken.document, 10);
        ui.notifications.info("Квест сдан! Репутация +10");

        await BlueManFlagHandler.completeQuest(dialog.npcToken.document);
    }

    // --- АНАЛИЗ (ИНТЕЛЛЕКТ/РАССЛЕДОВАНИЕ) ---
    static handleAnalysis(dialog) {
        return requestGM('analyze', {
            ...tokenReference(dialog.npcToken.document), playerTokenId: dialog.playerToken?.id
        });
    }

    static async runAnalysis(npcTokenDoc, playerActor, sender) {
        const adapter = BlueManSystemManager.adapter;
        
        await BlueManButtonHandler._addSystemLog(npcTokenDoc, `🔎 Анализ существа...`);

        // Расследование через адаптер
        const pMod = adapter.getSkillValue(playerActor, "inv");
        const rollFormula = adapter.getSkillRollFormula(pMod);
        const roll = new Roll(rollFormula);
        await roll.evaluate();
        
        await roll.toMessage({ 
            flavor: `🔍 <b>Анализ существа</b> (${adapter.getSkillLabel("inv")})`, 
            speaker: ChatMessage.getSpeaker({ actor: playerActor }) 
        });

        const total = roll.total;
        let promptInstruction = "";

        if (total >= 20) {
            promptInstruction = "Reveal EVERYTHING: Appearance, Race/Type, Habitat, Weaknesses, Resistances, HP, and Armor Class.";
        } else if (total >= 16) {
            promptInstruction = "Reveal: Appearance, Race/Type, Habitat, Weaknesses, and Resistances. (Do NOT reveal HP/AC).";
        } else if (total >= 10) {
            promptInstruction = "Reveal: Appearance, Race/Type, Habitat, and ONE Weakness (if any).";
        } else if (total >= 2) {
            promptInstruction = "Reveal ONLY: Appearance and Race/Type. Mention distinctive features.";
        } else {
            promptInstruction = "The player understands NOTHING. Describe confusing or misleading features.";
        }

        const triggerText = `
        [SYSTEM EVENT]: The player ANALYZES you (Roll: ${total}). 
        INSTRUCTION: ${promptInstruction}
        Format: Provide a concise, narrative observation describing yourself based strictly on the allowed info above.
        `;

        await BlueManFlagHandler.replyToNPC(npcTokenDoc, playerActor, sender, triggerText, { recordPlayer: false });
        return true;
    }

    // --- СОЦИАЛЬНЫЕ БРОСКИ И РЕПУТАЦИЯ ---
    static async handleSocialAction(action, dialog) {
        const result = await requestGM('social', {
            ...tokenReference(dialog.npcToken.document), playerTokenId: dialog.playerToken?.id, action
        });
        if (!result) return;
        const notify = result.success ? 'info' : 'warn';
        ui.notifications[notify](`${result.label}: ${result.success ? 'Успех' : 'Провал'}. (${result.player} vs ${result.npc})`);
    }

    static async runSocialAction(action, dialog, sender) {

        const playerActor = dialog.playerToken.actor;
        const npcActor = dialog.npcToken.actor;
        const npcTokenDoc = dialog.npcToken.document;
        const adapter = BlueManSystemManager.adapter;

        if (!playerActor || !npcActor) return ui.notifications.error("Ошибка: Актеры не найдены.");

        const configMap = {
            "roll-insight": { 
                skill: "ins", contestSkill: "dec", contestAbility: "cha", label: "Проницательность", icon: "👁️", flagKey: "insightSuccess",
                promptSuccess: "Player Insight SUCCESS. Reveal a hint about your secret.",
                promptFail: "Player Insight FAILED. You are suspicious."
            },
            "roll-persuasion": { 
                skill: "per", contestSkill: "ins", contestAbility: "wis", label: "Убеждение", icon: "💬", flagKey: "persuaded",       
                promptSuccess: "Player Persuasion SUCCESS. You are friendly/agreeable.",
                promptFail: "Player Persuasion FAILED. You refuse."
            },
            "roll-intimidation": { 
                skill: "itm", contestSkill: "ins", contestAbility: "wis", label: "Запугивание", icon: "💀", flagKey: "intimidated",     
                promptSuccess: "Player Intimidation SUCCESS. You are scared.",
                promptFail: "Player Intimidation FAILED. You are NOT scared."
            },
            "roll-performance": { 
                skill: "prf", contestSkill: "ins", contestAbility: "wis", label: "Выступление", icon: "🎵", flagKey: "performed",       
                promptSuccess: "Player Performance SUCCESS. You are charmed.",
                promptFail: "Player Performance FAILED. You are unimpressed."
            }
        };

        const config = configMap[action];
        if (!config) return null;

        await BlueManButtonHandler._addSystemLog(npcTokenDoc, `${config.icon} <b>Попытка:</b> ${config.label}`);

        // 1. БРОСОК ИГРОКА через адаптер
        const pMod = adapter.getSkillValue(playerActor, config.skill);
        const pFormula = adapter.getSkillRollFormula(pMod);
        const pRoll = new Roll(pFormula);
        await pRoll.evaluate();
        const pTotal = pRoll.total;
        
        const isCritSuccess = adapter.isCritSuccess(pRoll);
        const isCritFail = adapter.isCritFail(pRoll);

        if (!sender.isGM) {
            await pRoll.toMessage({ 
                flavor: `🎲 <b>${config.label}</b> (Игрок)`, 
                speaker: ChatMessage.getSpeaker({ actor: playerActor }) 
            });
        }

        // 2. БРОСОК NPC (Встречный) через адаптер
        const nMod = adapter.getSkillValue(npcActor, config.contestSkill);
        const nFormula = adapter.getSkillRollFormula(nMod);
        const nRoll = new Roll(nFormula);
        await nRoll.evaluate();
        const nTotal = nRoll.total;
        const nLabel = adapter.getSkillLabel(config.contestSkill);

        // 3. ИТОГ
        const isSuccess = pTotal >= nTotal;
        let repChange = 0;

        if (action !== "roll-insight") {
            if (isSuccess) {
                repChange = isCritSuccess ? 8 : 4;
            } else {
                repChange = isCritFail ? -8 : -4;
            }
            await BlueManFlagHandler.changeReputation(npcTokenDoc, repChange);
        }

        // 4. КАРТОЧКА
        if (!sender.isGM) {
            const resultColor = isSuccess ? "#2ecc71" : "#e74c3c"; 
            const resultText = isSuccess ? "УСПЕХ" : "ПРАВАЛ";
            let repText = "";
            if (repChange !== 0) {
                const sign = repChange > 0 ? "+" : "";
                const color = repChange > 0 ? "#f1c40f" : "#e74c3c";
                repText = `<br><span style="font-size:0.9em; color:${color}; font-weight:bold;">Отношение: ${sign}${repChange}</span>`;
            }

            await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor: npcActor }),
                content: `
                    <div style="background: rgba(15, 10, 6, 0.95); color: #ecf0f1; padding: 10px; border: 2px solid #7e6345; border-radius: 4px; font-family: 'Signika', sans-serif; box-shadow: 0 0 5px rgba(0,0,0,0.5);">
                        <h3 style="border-bottom: 1px solid #7e6345; margin-top:0; padding-bottom: 5px; color: #f1c40f; text-align:center; display:flex; align-items:center; justify-content:center; gap:8px;">
                            <i class="fas fa-gavel"></i> Социальный Поединок
                        </h3>
                        <div style="display:flex; justify-content:space-between; margin-bottom: 4px; align-items:center;">
                            <span><i class="${adapter.id === 'cyberpunk-red-core' ? 'fas fa-dice-d10' : 'fas fa-dice-d20'}"></i> Игрок:</span>
                            <b style="font-size:1.1em;">${pTotal}</b>
                        </div>
                        <div style="text-align:right; font-size: 0.8em; color: #bdc3c7; margin-bottom: 8px;">
                            ${config.label} (Mod: ${pMod >= 0 ? '+' : ''}${pMod})
                        </div>
                        <div style="border-top: 1px dashed #555; margin: 5px 0;"></div>
                        <div style="display:flex; justify-content:space-between; margin-bottom: 4px; align-items:center;">
                            <span><i class="fas fa-shield-alt"></i> ${npcActor.name}:</span>
                            <b style="font-size:1.1em;">${nTotal}</b>
                        </div>
                        <div style="text-align:right; font-size: 0.8em; color: #bdc3c7; margin-bottom: 10px;">
                            ${nLabel} (Mod: ${nMod >= 0 ? '+' : ''}${nMod})
                        </div>
                        <div style="text-align: center; font-weight: bold; font-size: 1.4em; padding: 8px 0; background: rgba(0,0,0,0.3); border-radius: 4px; color: ${resultColor}; border: 1px solid ${resultColor};">
                            ${resultText}
                        </div>
                        <div style="text-align:center; margin-top:5px;">
                            ${repText}
                        </div>
                    </div>
                `,
                style: CONST.CHAT_MESSAGE_STYLES.OTHER,
                sound: null 
            });
        }

        let currentStatus = npcTokenDoc.getFlag(MOD_ID, 'socialStatus') || {};
        
        if (isSuccess) {
            currentStatus[config.flagKey] = true;
            await BlueManFlagHandler.set(npcTokenDoc, 'socialStatus', currentStatus);
        }

        const result = { success: isSuccess, label: config.label, player: pTotal, npc: nTotal };
        if (sender.isGM) return result;

        let promptBase = isSuccess ? config.promptSuccess : config.promptFail;
        if (repChange !== 0) {
            promptBase += ` Your opinion of the player has shifted by ${repChange} points.`;
        }
        const triggerText = `[SYSTEM EVENT]: ${promptBase} (Rolled ${pTotal} vs Opposition ${nTotal})`;
        try {
            await BlueManFlagHandler.replyToNPC(npcTokenDoc, playerActor, sender, triggerText, {
                recordPlayer: false, socialStatus: currentStatus
            });
        } catch (error) {
            console.warn('Blue Man AI | Social roll recorded without NPC feedback', error);
        }
        return result;
    }
    
    // --- ПЕРЕДАТЬ ПРЕДМЕТ И ДЕНЬГИ (ИГРОК -> НПС) ---
    static async handleOfferItem(dialog) {
        const playerActor = dialog.playerToken.actor;
        const npcTokenDoc = dialog.npcToken.document;

        if (!playerActor) return;

        const adapter = BlueManSystemManager.adapter;
        const currencyConfig = adapter.getCurrencyConfig(playerActor);

        const items = adapter.getTransferableItems(playerActor);

        const hasAnyMoney = Object.values(currencyConfig).some(c => (c.max || 0) > 0);
        if (items.length === 0 && !hasAnyMoney) {
            return ui.notifications.warn("Ваш инвентарь и кошелек пусты.");
        }

        let content = `<div style="padding: 4px; color: #cbb497; font-family: 'Signika', sans-serif;">`;

        // 1. Секция валюты
        if (Object.keys(currencyConfig).length > 0) {
            content += `
            <div style="margin-bottom: 12px;">
                <strong style="color: #f1c40f; display: flex; align-items: center; gap: 6px; margin-bottom: 6px;">
                    <i class="fas fa-coins"></i> Передать валюту / монеты:
                </strong>
                <div style="display: grid; grid-template-columns: 1fr; gap: 4px;">`;
            for (const [key, data] of Object.entries(currencyConfig)) {
                content += `
                <div style="display: flex; align-items: center; justify-content: space-between; background: rgba(0,0,0,0.25); padding: 4px 8px; border-radius: 4px; border: 1px solid rgba(74,59,42,0.4);">
                    <span title="${data.label}" style="color:#e0d0b8;"><i class="${data.icon}" style="width: 20px; text-align: center; color: #e67e22;"></i> ${data.label || key.toUpperCase()}</span>
                    <div style="display: flex; align-items: center; gap: 4px;">
                        <input type="number" name="currency-${key}" value="0" min="0" max="${data.max}" style="width: 65px; text-align: right; background: #110e0b; color: #fff; border: 1px solid #4a3b2a; border-radius: 3px; padding: 2px 4px;">
                        <span style="font-size: 11px; color: #888; width: 45px; text-align: right;">/${data.max}</span>
                    </div>
                </div>`;
            }
            content += `</div></div>`;
        }

        // 2. Секция предметов
        content += `
        <div style="margin-bottom: 6px;">
            <strong style="color: #3498db; display: flex; align-items: center; gap: 6px; margin-bottom: 6px;">
                <i class="fas fa-box-open"></i> Передать предмет:
            </strong>
        </div>
        <div class="blue-man-item-list" style="max-height: 180px; overflow-y: auto; border: 1px solid rgba(74,59,42,0.4); border-radius: 4px; padding: 4px; background: rgba(0,0,0,0.2);">
            <label class="blue-man-item-row" style="display:flex; align-items:center; gap:8px; margin-bottom:4px; padding:4px; border-bottom:1px solid rgba(74,59,42,0.3); cursor:pointer;">
                <input type="radio" name="itemId" value="" checked style="margin:0;">
                <span style="color:#888; font-style: italic;">— Без предмета (только деньги) —</span>
            </label>`;

        items.forEach(i => {
            const qty = i.system?.quantity || 1;
            content += `
            <label class="blue-man-item-row" style="display:flex; align-items:center; gap:8px; margin-bottom:4px; padding:4px; border-bottom:1px solid rgba(74,59,42,0.3); cursor:pointer;">
                <input type="radio" name="itemId" value="${i.id}" style="margin:0;">
                <img src="${i.img}" width="28" height="28" style="border:1px solid #4a3b2a; background:#000; border-radius: 2px;">
                <span style="color:#e0d0b8; font-weight:bold;">${i.name}</span>
                <span style="color:#888; font-size:0.9em; margin-left:auto;">x${qty}</span>
            </label>`;
        });
        content += `</div></div>`;

        new DialogV2({
            window: { title: `Передать НПС (${dialog.npcToken.name})` },
            classes: ['blue-man-ai-window'],
            content,
            buttons: [{
                action: 'offer',
                icon: 'fas fa-hand-holding-usd',
                label: 'Передать',
                default: true,
                callback: async (_event, button) => {
                        const html = $(button.form);
                        // Читаем валюту
                        const transferCurrency = {};
                        let hasCurrency = false;
                        for (const key of Object.keys(currencyConfig)) {
                            const val = Math.max(0, parseInt(html.find(`input[name="currency-${key}"]`).val()) || 0);
                            const maxVal = currencyConfig[key].max || 0;
                            const finalVal = Math.min(val, maxVal);
                            if (finalVal > 0) {
                                transferCurrency[key] = finalVal;
                                hasCurrency = true;
                            }
                        }

                        // Читаем предмет
                        const itemId = html.find('input[name="itemId"]:checked').val();
                        if (!itemId && !hasCurrency) {
                            ui.notifications.warn("Укажите сумму монет или выберите предмет для передачи.");
                            return;
                        }
                        if (await BlueManFlagHandler.transferItem(npcTokenDoc, dialog.playerToken, itemId || null, transferCurrency)) {
                            ui.notifications.info('Дар передан.');
                            await dialog.render();
                        }
                }
            }]
        }).render({ force: true });
    }

    // --- УПРАВЛЕНИЕ ТОРГОВЛЕЙ ---
    static async handleUtilityAction(action, dialog) {
        if (action === "dm-give-item") return this.giveItemToPlayer(dialog);
        
        const shop = game.settings.get(MOD_ID, 'shopSystem') || 'auto';
        const thmActive = ['auto', 'thm'].includes(shop) && Boolean(game.THM?.uiManager);
        const ipActive = (shop === 'item-piles' || (shop === 'auto' && !thmActive))
            && Boolean(game.modules.get('item-piles')?.active && game.itempiles?.API);

        if (action === "trade-open") {
            if (thmActive) {
                const isTHMShop = dialog.npcToken.document.getFlag("treasure-hoard-manager", "data")?.type === "shop";
                if (isTHMShop) return game.THM.uiManager.showShopInterface(dialog.npcToken.actor);
            }
            if (ipActive) {
                if (game.itempiles.API.isValidItemPile(dialog.npcToken.document)) {
                    return game.itempiles.API.renderItemPileInterface(dialog.npcToken);
                }
            }
            return ui.notifications.warn("Магазин не настроен или модуль отключен.");
        }
        
        if (action === "dm-toggle-merchant") {
            if (!game.user.isGM) return;
            
            if (thmActive) {
                game.THM.uiManager.showConfig(dialog.npcToken.actor);
            } else if (ipActive) {
                const isMerchantIP = game.itempiles.API.isValidItemPile(dialog.npcToken.document);
                if (isMerchantIP) {
                    await game.itempiles.API.revertTokensFromItemPiles(dialog.npcToken);
                } else {
                    await game.itempiles.API.turnTokensIntoItemPiles(dialog.npcToken, {
                        pileSettings: { type: "merchant", merchant: { type: "merchant" } }
                    });
                }
            } else {
                ui.notifications.warn("Модуль магазина не активен.");
            }
            setTimeout(() => dialog.render(), 500);
        }
    }

    // --- ВЫДАТЬ НАГРАДУ (НПС -> ИГРОК) ---
    static async giveItemToPlayer(dialog) {
        const npc = dialog.npcToken.actor;
        const player = dialog.playerToken.actor;
        const adapter = BlueManSystemManager.adapter;
        
        const items = adapter.getTransferableItems(npc);
        
        const currencyConfig = adapter.getCurrencyConfig(npc);

        let htmlContent = `<div style="padding: 10px;">`;
        if (items.length > 0) {
            htmlContent += `<div style="margin-bottom: 15px; color:#cbb497;"><strong>Предметы:</strong><div class="blue-man-item-list" style="max-height: 150px; overflow-y: auto;">`;
            items.forEach(i => {
                htmlContent += `
                <label class="blue-man-item-row" style="display:flex; align-items:center; gap:8px; margin-bottom:4px; cursor:pointer;">
                    <input type="checkbox" name="itemIds" value="${i.id}">
                    <img src="${i.img}" width="24" height="24" style="border:1px solid #4a3b2a;">
                    <span style="color:#e0d0b8;">${i.name}</span>
                    <span style="color:#888; margin-left:auto;">x${i.system.quantity || 1}</span>
                </label>`;
            });
            htmlContent += `</div></div>`;
        } else {
            htmlContent += `<p style="color: #777;"><i>У НПС нет предметов для передачи.</i></p>`;
        }

        htmlContent += `<strong style="color:#cbb497;">Валюта:</strong><div style="display: grid; grid-template-columns: 1fr; gap: 5px;">`;
        for (const [key, data] of Object.entries(currencyConfig)) {
            htmlContent += `
            <div style="display: flex; align-items: center; justify-content: space-between; background: rgba(0,0,0,0.2); padding: 4px; border-radius: 3px;">
                <span title="${data.label}" style="color:#e0d0b8;"><i class="${data.icon}" style="width: 20px; text-align: center;"></i> ${key.toUpperCase()}</span>
                <input type="number" name="currency-${key}" value="0" min="0" max="${data.max}" style="width: 60px; text-align: right;">
                <span style="font-size: 10px; color: #888; width: 40px; text-align: right;">/${data.max}</span>
            </div>`;
        }
        htmlContent += `</div></div>`;

        new DialogV2({
            window: { title: `Награда от ${npc.name}` },
            classes: ['blue-man-ai-window'],
            content: htmlContent,
            buttons: [{
                action: 'give',
                icon: 'fas fa-hand-holding-usd',
                label: 'Выдать награду',
                default: true,
                callback: async (_event, button) => {
                        const form = button.form;
                        const selectedCheckboxes = form.querySelectorAll('input[name="itemIds"]:checked');
                        const itemIds = Array.from(selectedCheckboxes).map(cb => cb.value);
                        
                        const transferCurrency = {};
                        let hasCurrency = false;
                        for (const key of Object.keys(currencyConfig)) {
                            const val = parseInt(form.querySelector(`input[name="currency-${key}"]`).value) || 0;
                            if (val > 0) {
                                transferCurrency[key] = val;
                                hasCurrency = true;
                            }
                        }

                        if (itemIds.length === 0 && !hasCurrency) return;

                        if (await requestGM('manualReward', {
                            ...tokenReference(dialog.npcToken.document), playerTokenId: dialog.playerToken.id,
                            itemIds, currency: transferCurrency
                        })) ui.notifications.info('Награда передана.');
                }
            }]
        }).render({ force: true });
    }

    // --- ВСПОМОГАТЕЛЬНЫЙ МЕТОД ДЛЯ ЛОГА ---
    static async _addSystemLog(tokenDoc, message) {
        let history = tokenDoc.getFlag(MOD_ID, 'chatHistory') || [];
        history.push({ 
            speaker: "Система", 
            text: `<i>${message}</i>`, 
            isSystem: true 
        });
        await BlueManFlagHandler.set(tokenDoc, 'chatHistory', history);
    }
}
