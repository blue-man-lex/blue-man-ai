import { dialogueLanguages } from './dialogue-languages.js';
import { MOD_ID } from './settings.js';
import { queueDialogue, requestGM, sendEvent } from './transport.js';

export function tokenReference(tokenDoc) {
    return { sceneId: tokenDoc.parent?.id, tokenId: tokenDoc.id };
}

export function rewardLootVersion(loot) {
    const serialized = JSON.stringify(loot);
    let version = 2166136261;
    for (let index = 0; index < serialized.length; index++) {
        version = Math.imul(version ^ serialized.charCodeAt(index), 16777619);
    }
    return version >>> 0;
}

export function privateDialogueHistory(tokenDoc, ownerId) {
    return game.messages.filter(message => {
        const flags = message.getFlag(MOD_ID, 'privateDialogue');
        return flags?.tokenUuid === tokenDoc.uuid && flags.ownerId === ownerId && message.whisper.includes(ownerId)
            && (flags.role === 'player' ? message.author?.id === ownerId : message.author?.isGM);
    }).slice(-50).map(message => {
        const flags = message.getFlag(MOD_ID, 'privateDialogue');
        return { speaker: message.speaker.alias, text: readWhisperText(message), language: flags.language, languageSalt: message.id, isWhisper: true, ownerId: flags.ownerId };
    });
}

export function readWhisperText(message) {
    const content = document.createElement('div');
    content.innerHTML = message.content;
    return content.textContent;
}

function createPrivateDialogueMessage(tokenDoc, sender, speaker, text, role, recipient, language) {
    const content = document.createElement('div');
    content.textContent = text;
    return ChatMessage.create({
        content: content.innerHTML, speaker: { alias: speaker },
        whisper: [...new Set([sender.id, recipient.id])],
        flags: {
            [MOD_ID]: { privateDialogue: { tokenUuid: tokenDoc.uuid, ownerId: sender.id, role, language } },
            ...(language ? { polyglot: { language } } : {})
        }
    });
}
import { callGemini } from './ai-logic.js'; 
import { NpcCollector } from './npc-collector.js';
import { QuestService } from '../systems/quest-system/quest-service.js';
import { BlueManSystemManager } from '../systems/adapters/system-manager.js';

export class BlueManFlagHandler {
    
    static async showBubble(tokenDoc, text, emote, { language, languageSalt, pan = false } = {}) {
        if (!text?.trim()) return;
        const recipients = tokenDoc.hidden ? game.users.filter(user => user.active && user.isGM).map(user => user.id) : undefined;
        try {
            await sendEvent('showBubble', { ...tokenReference(tokenDoc), text, emote, language, languageSalt, pan }, recipients);
        } catch (error) {
            console.warn('Blue Man AI | Не удалось отправить облачко реплики.', error);
        }
    }

    // --- ОБРАБОТКА КВЕСТОВ ---

    /**
     * Получение UUID квеста с каскадным поиском: Токен -> Актер токена -> Базовый Актер
     */
    static getQuestUuid(tokenDoc) {
        if (!tokenDoc) return null;
        return tokenDoc.getFlag(MOD_ID, 'questJournalUuid')
            || tokenDoc.actor?.getFlag(MOD_ID, 'questJournalUuid')
            || (tokenDoc.actorId ? game.actors?.get(tokenDoc.actorId)?.getFlag(MOD_ID, 'questJournalUuid') : null)
            || null;
    }

    /**
     * Проверка активности квеста с каскадным поиском
     */
    static isQuestActive(tokenDoc) {
        if (!tokenDoc) return false;
        const val = tokenDoc.getFlag(MOD_ID, 'isQuestActive')
            ?? tokenDoc.actor?.getFlag(MOD_ID, 'isQuestActive')
            ?? (tokenDoc.actorId ? game.actors?.get(tokenDoc.actorId)?.getFlag(MOD_ID, 'isQuestActive') : null);
        return val ?? true;
    }

    /**
     * Определение, является ли предмет квестовым:
     * 1. Наличие "QUEST" или "КВЕСТ" в названии предмета (в скобках [QUEST] или как слово/часть названия).
     * 2. Наличие "QUEST" или "КВЕСТ" в описании предмета (description).
     * 3. Наличие тегов Tagger ("QuestItem", "Квест", "QUEST") или флагов ([MOD_ID].isQuestItem).
     * 4. Упоминание названия предмета в журнале активного квеста данного НПС.
     */
    static isQuestItem(itemData, tokenDoc = null) {
        if (!itemData) return false;

        const nameUpper = String(itemData.name || "").toUpperCase();
        
        // 1. Поиск в названии предмета
        if (nameUpper.includes("QUEST") || nameUpper.includes("КВЕСТ")) {
            return true;
        }

        // 2. Поиск в описании предмета
        const rawDesc = itemData.system?.description?.value 
            || itemData.system?.description 
            || itemData.system?.unidentified?.description 
            || "";
        const descUpper = String(rawDesc).toUpperCase();
        if (descUpper.includes("QUEST") || descUpper.includes("КВЕСТ")) {
            return true;
        }

        // 3. Теги Tagger или флаги предмета
        const tags = itemData.flags?.tagger?.tags || [];
        if (Array.isArray(tags) && tags.some(t => {
            const tu = String(t).toUpperCase();
            return tu.includes("QUEST") || tu.includes("КВЕСТ");
        })) {
            return true;
        }
        if (itemData.flags?.[MOD_ID]?.isQuestItem) {
            return true;
        }

        // 4. Проверка контекста активного квеста НПС (если передан tokenDoc)
        if (tokenDoc) {
            const questUuid = this.getQuestUuid(tokenDoc);
            const isQuestActive = this.isQuestActive(tokenDoc);
            if (questUuid && isQuestActive) {
                try {
                    const questDoc = fromUuidSync(questUuid);
                    let questText = "";
                    if (questDoc?.documentName === "JournalEntryPage") {
                        questText = questDoc.text?.content || "";
                    } else if (questDoc?.pages && questDoc.pages.size > 0) {
                        questText = questDoc.pages.contents.map(p => p.text?.content || "").join(" ");
                    }
                    const cleanQuest = questText.replace(/<\/?[^>]+(>|$)/g, " ").toUpperCase();
                    const itemName = String(itemData.name || "").trim().toUpperCase();
                    if (itemName.length >= 3 && cleanQuest.includes(itemName)) {
                        return true;
                    }
                } catch (e) {
                    console.warn("Blue Man AI | Ошибка при сопоставлении предмета с журналом квеста:", e);
                }
            }
        }

        return false;
    }

    static async offerQuest(tokenDoc, questUuid) {
        const doc = await fromUuid(questUuid);
        if (!doc) return;

        const sourceName = tokenDoc.name;

        await sendEvent('showQuestOffer', {
            ...tokenReference(tokenDoc), questUuid, questName: doc.name, sourceName
        }, game.users.filter(user => user.active && !user.isGM).map(user => user.id));

        let history = tokenDoc.getFlag(MOD_ID, 'chatHistory') || [];
        history.push({ 
            speaker: "Система", 
            text: `<span style="color:#3498db"><b>Предложено задание:</b> ${doc.name}</span>`, 
            isSystem: true 
        });
        await tokenDoc.setFlag(MOD_ID, 'chatHistory', history);
    }

    static acceptQuest(questUuid, source) {
        return requestGM('acceptQuest', { questUuid, source });
    }

    static questConclusion(tokenDoc, questUuid, result) {
        return requestGM('resolveQuest', { ...tokenReference(tokenDoc), questUuid, result });
    }

    // --- БОЛВАНКА ДЛЯ НАГРАД ДОСКИ ОБЪЯВЛЕНИЙ ---
    
    static async _getOrCreateBoardRewardActor() {
        // Ищем существующего актера для наград доски
        let actor = game.actors.find(a => a.getFlag(MOD_ID, 'isBoardRewardActor'));
        
        if (!actor) {
            // Динамически получаем первый доступный тип актера для текущей системы (чтобы не было ошибок в CPR и других)
            const validActorType = game.documentTypes?.Actor?.[0] || "character";
            
            // Создаем нового актера-болванку
            const actorData = {
                name: "Сундук наград доски объявлений",
                type: validActorType,
                img: "icons/containers/chest/chest-reinforced-steel-brown.webp",
                system: {},
                prototypeToken: {
                    name: "Сундук наград",
                    disposition: 0,
                    displayBars: 0,
                    bar1: { attribute: "hp" },
                    bar2: { attribute: null },
                    lockRotation: true,
                    vision: { enabled: false },
                    actorLink: false
                }
            };
            
            actor = await Actor.create(actorData);
            await actor.setFlag(MOD_ID, 'isBoardRewardActor', true);
            ui.notifications.info("Создан актер для наград доски объявлений");
        }
        
        return actor;
    }
    
    // [NEW] ЗАПРОС ИГРОКА "ЗАБРАТЬ ПРЕДМЕТ"
    static requestClaimReward(containerUuid, index, version, actorUuid) {
        return requestGM('claimReward', { containerUuid, index, version, actorUuid });
    }

    static async claimReward(container, index, version, actor) {
        const loot = container.getFlag(MOD_ID, 'questLoot') ?? [];
        const reward = loot[index];
        if (!reward?.data || rewardLootVersion(loot) !== version) {
            const error = new Error('Список наград изменился.');
            error.code = 'STALE_LOOT';
            throw error;
        }

        const undo = await this.creditItem(actor, reward.data);
        try {
            await container.setFlag(MOD_ID, 'questLoot', loot.filter((_, position) => position !== index));
        } catch (error) {
            await undo();
            throw error;
        }
        return reward.name;
    }

    static async creditItem(actor, data) {
        const existing = actor.items.find(item => item.name === data.name && item.type === data.type);
        if (existing?.system?.quantity !== undefined) {
            const quantity = existing.system.quantity;
            const updated = await this.addItemToActor(actor, data);
            if (!updated) throw new Error('Не удалось зачислить предмет.');
            return () => existing.update({ 'system.quantity': quantity });
        }
        const item = await this.addItemToActor(actor, data);
        if (!item) throw new Error('Не удалось создать предмет.');
        return () => item.delete();
    }

    static async moveInventoryItem(item, recipient) {
        const data = item.toObject();
        delete data._id;
        if (data.system?.quantity !== undefined) data.system.quantity = 1;

        const undo = await this.creditItem(recipient, data);
        try {
            if (item.system?.quantity > 1) {
                await item.update({ 'system.quantity': item.system.quantity - 1 });
            } else {
                await item.delete();
            }
        } catch (error) {
            await undo();
            throw error;
        }
        return data;
    }

    static async triggerAlarm(tokenDoc) {
        if (!game.user.isGM) return false;
        if (!game.paused) game.togglePause(true, { broadcast: true });
        await this.changeReputation(tokenDoc, -30);
        await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: tokenDoc.actor }),
            content: '<b>СТРАЖА! МЕНЯ ГРАБЯТ!</b>',
            style: CONST.CHAT_MESSAGE_STYLES.IC
        });
        await this.appendEntry(tokenDoc, { speaker: 'Система', text: 'Неудачная кража. Тревога!', isSystem: true });
        return true;
    }

    static async appendEntry(tokenDoc, entry, speakerToken = null, { pan = false } = {}) {
        const history = tokenDoc.getFlag(MOD_ID, 'chatHistory') ?? [];
        const chatHistory = [...history, entry];
        if (!speakerToken || entry.isWhisper) return tokenDoc.setFlag(MOD_ID, 'chatHistory', chatHistory);
        return tokenDoc.update({
            [`flags.${MOD_ID}.chatHistory`]: chatHistory,
            [`flags.${MOD_ID}.sceneSpeech`]: {
                id: foundry.utils.randomID(), tokenId: speakerToken.id, pan
            }
        });
    }

    // --- ЗАВЕРШЕНИЕ КВЕСТА (СТАРОЕ) ---
    static async completeQuest(tokenDoc) {
        const npcData = NpcCollector.collect(tokenDoc);
        let history = tokenDoc.getFlag(MOD_ID, 'chatHistory') || [];

        history.push({ 
            speaker: "Система", 
            text: `<span style="color:#2ecc71; font-weight:bold;">✅ Игрок сообщил о выполнении квеста.</span>`, 
            isSystem: true 
        });
        await tokenDoc.setFlag(MOD_ID, 'chatHistory', history);

        const triggerText = `[SYSTEM EVENT]: Player REPORTED that the QUEST IS COMPLETE. If you promised a reward, give it now. React with gratitude or satisfaction.`;
        
        try {
            const response = await callGemini(triggerText, npcData, { languageInfo: { hasShared: true } }, history);
            history.push({ speaker: npcData.name, text: response, isSystem: false, ownerId: game.user.id });
            await tokenDoc.setFlag(MOD_ID, 'chatHistory', history);
        } catch (err) { console.error(err); }
    }

    // --- ПРИЕМ ПРЕДМЕТА И ДЕНЕГ ---
    static transferItem(tokenDoc, playerToken, itemId, currency) {
        return requestGM('transferItem', { ...tokenReference(tokenDoc), playerTokenId: playerToken.id, itemId, currency });
    }

    static async transferGift(tokenDoc, source, item, currency) {
        const target = tokenDoc.actor;
        const adapter = BlueManSystemManager.adapter;
        const sourceDebit = adapter.updateCurrency(source, Object.fromEntries(
            Object.entries(currency).map(([key, amount]) => [key, -amount])
        ));
        const targetCredit = adapter.updateCurrency(target, currency);
        const snapshot = (actor, values) => Object.fromEntries(
            Object.keys(values).map(path => [path, foundry.utils.getProperty(actor, path)])
        );
        const sourceRestore = snapshot(source, sourceDebit);
        const targetRestore = snapshot(target, targetCredit);
        const undo = [];

        try {
            if (Object.keys(sourceDebit).length) {
                await source.update(sourceDebit);
                undo.push(() => source.update(sourceRestore));
                await target.update(targetCredit);
                undo.push(() => target.update(targetRestore));
            }
            if (item) await this.moveInventoryItem(item, target);
        } catch (error) {
            for (const restore of undo.reverse()) {
                try { await restore(); }
                catch (rollbackError) { console.error('Blue Man AI | Failed to restore gift balance', rollbackError); }
            }
            throw error;
        }

        const gift = [item?.name, ...Object.entries(currency).map(([key, amount]) => `${amount} ${key.toUpperCase()}`)]
            .filter(Boolean).join(', ');
        try {
            await this.appendEntry(tokenDoc, { speaker: 'Система', text: `${source.name} передал: ${gift}`, isSystem: true });
            await this.changeReputation(tokenDoc, item && this.isQuestItem(item.toObject(), tokenDoc) ? 5 : 1);
            void queueDialogue(tokenReference(tokenDoc), () => this.replyToNPC(tokenDoc, source, { id: game.user.id, name: game.user.name, isGM: false },
                `[SYSTEM EVENT]: Player gave you a gift: ${gift}. React according to your personality.`, {
                    recordPlayer: false
                }
            )).catch(error => console.warn('Blue Man AI | NPC gift response unavailable', error));
        } catch (error) {
            console.warn('Blue Man AI | Gift recorded without NPC feedback', error);
        }
        return true;
    }

    // --- РЕПУТАЦИЯ ---
    static async changeReputation(tokenDoc, delta) {
        if (game.user.isGM) {
            let currentRep = tokenDoc.getFlag(MOD_ID, 'reputation');
            if (currentRep === undefined || currentRep === null) currentRep = 50;

            let newRep = Math.clamp(currentRep + delta, 0, 100);

            if (newRep !== currentRep) {
                await this.set(tokenDoc, 'reputation', newRep);

                const shopPref = game.settings.get(MOD_ID, "shopSystem") || "auto";
                const thmActive = !!game.THM;
                const ipActive = !!game.modules.get("item-piles")?.active;

                const useTHM = (shopPref === "thm" && thmActive) || (shopPref === "auto" && thmActive);
                const useIP = (shopPref === "item-piles" && ipActive) || (shopPref === "auto" && !useTHM && ipActive);

                // --- [THM INTEGRATION] ---
                if (useTHM) {
                    const thmSettings = tokenDoc.getFlag("treasure-hoard-manager", "settings");
                    if (thmSettings && thmSettings.specific?.useReputation) {
                        const baseMarkup = 100; 
                        const repDiff = 50 - newRep; 
                        const dynamicMarkup = Math.max(10, Math.round(baseMarkup + (repDiff * 0.8))); 
                        
                        await tokenDoc.setFlag("treasure-hoard-manager", "settings.specific.priceMarkup", dynamicMarkup);
                        console.log(`Blue Man AI | THM shop markup adjusted to ${dynamicMarkup}% due to reputation ${newRep}`);
                    }
                }

                // --- [ITEM PILES INTEGRATION] ---
                if (useIP) {
                    try {
                        const pilesData = tokenDoc.getFlag("item-piles", "data");
                        if (pilesData && pilesData.type === "merchant") {
                            let newPriceMod = 1.5 - (newRep / 100);
                            newPriceMod = Math.round(newPriceMod * 100) / 100;
                            if (game.itempiles.API && typeof game.itempiles.API.updateItemPile === 'function') {
                                await game.itempiles.API.updateItemPile(tokenDoc, { merchant: { priceModifiers: { buy: newPriceMod } } });
                            } else {
                                await tokenDoc.update({ "flags.item-piles.data.merchant.priceModifiers.buy": newPriceMod });
                            }
                        }
                    } catch (e) { console.warn("Item Piles update failed:", e); }
                }
            }
            return;
        }
        return false;
    }

    static addViewer(tokenDoc) {
        return requestGM('viewer', { ...tokenReference(tokenDoc), open: true });
    }

    static removeViewer(tokenDoc) {
        return requestGM('viewer', { ...tokenReference(tokenDoc), open: false });
    }

    static sendForceOpen(targetUserId, npcTokenId, playerTokenId, greetingText, socialStatus, patrolId = null) {
        return sendEvent('forceOpen', {
            sceneId: canvas.scene.id, npcTokenId, playerTokenId, greetingText, socialStatus, patrolId
        }, [targetUserId]);
    }

    static set(tokenDoc, key, value) {
        if (!game.user.isGM) return false;
        return tokenDoc.setFlag(MOD_ID, key, value);
    }

    static unset(tokenDoc, key) {
        if (!game.user.isGM) return false;
        return tokenDoc.unsetFlag(MOD_ID, key);
    }

    static async requestAI(dialog, text, options = {}) {
        const tokenDoc = dialog.npcToken.document;
        const data = { ...tokenReference(tokenDoc), playerTokenId: dialog.playerToken?.id };
        if (options.magicItemId) return requestGM('dialogue', { ...data, magicItemId: options.magicItemId });
        if (!(options.whisper ?? dialog.isWhisperingState)) return requestGM('dialogue', { ...data, text });
        const gm = game.users.activeGM;
        if (!gm || !text || text.length > 2000) {
            ui.notifications.warn('Шёпот требует подключённого ведущего и текста до 2000 знаков.');
            return false;
        }
        const message = await createPrivateDialogueMessage(tokenDoc, game.user, dialog.playerToken?.actor?.name ?? game.user.name, text, 'player', gm,
            dialogueLanguages(tokenDoc.actor, dialog.playerToken?.actor)?.playerLanguage);
        return requestGM('dialogue', { ...data, whisperMessageId: message.id }, { id: message.id });
    }

    static async replyToNPC(tokenDoc, playerActor, sender, text, {
        whisper = false, recordPlayer = true, socialStatus = {}, speakerToken = null
    } = {}) {
        const npcData = NpcCollector.collect(tokenDoc);
        if (!npcData) throw new Error('Персонаж NPC недоступен.');
        if (!socialStatus.insightSuccess && !sender.isGM) {
            if (npcData.secret && npcData.secret !== 'None') npcData.bio = npcData.bio?.split(npcData.secret).join('');
            npcData.secret = 'None';
        }

        const adapter = BlueManSystemManager.adapter;
        const playerLanguages = new Set(playerActor ? adapter.getLanguages(playerActor) : []);
        const shared = npcData.languages.find(language => playerLanguages.has(language));
        const polyglot = dialogueLanguages(tokenDoc.actor, playerActor);
        const languageInfo = polyglot ?? (playerActor
            ? { hasShared: Boolean(shared), sharedLang: shared, npcLangs: npcData.languages.join(', ') }
            : { hasShared: true });
        const languageSalt = foundry.utils.randomID();
        const understoodInput = (recordPlayer || whisper) && polyglot?.npcUnderstands === false
            ? '[SYSTEM EVENT]: The character speaks a language you do not understand. React without assuming what was said.'
            : text;
        const publicHistory = (tokenDoc.getFlag(MOD_ID, 'chatHistory') ?? []).filter(entry => !entry.isWhisper);
        const privateHistory = whisper ? privateDialogueHistory(tokenDoc, sender.id) : [];
        const message = {
            speaker: playerActor?.name ?? sender.name, text, isWhisper: whisper, ownerId: sender.id,
            ...(polyglot?.playerLanguage ? { language: polyglot.playerLanguage, languageSalt } : {})
        };
        const publicDialogue = recordPlayer && !whisper;
        if (publicDialogue) await this.appendEntry(tokenDoc, message, speakerToken, { pan: true });
        // The current user input is supplied separately to the provider.
        const history = [...publicHistory, ...privateHistory.filter(entry => !whisper || entry.text !== text)].slice(-50);
        let response;
        try {
            response = await callGemini(understoodInput, npcData, { socialStatus, isWhisper: whisper, languageInfo, tokenDoc }, history);
            if (typeof response !== 'string' || !response.trim() || /ИИ молчит|^\[Система:/i.test(response.trim())) {
                throw new Error('Провайдер не вернул реплику.');
            }
        } catch (error) {
            if (publicDialogue) {
                console.warn('Blue Man AI | Реплика игрока записана без ответа НПС.', error);
                return { replyUnavailable: true };
            }
            throw Object.assign(new Error('Провайдер AI не вернул реплику.', { cause: error }), { code: 'AI_UNAVAILABLE' });
        }

        const opinion = response.match(/\[OPINION:?\s*([+-]?\d+)\s*\]/i);
        if (opinion) await this.changeReputation(tokenDoc, Math.sign(Number(opinion[1])));
        const reply = {
            speaker: npcData.name, text: response.replace(/\[OPINION:?\s*[+-]?\d+\s*\]/gi, '').trim(),
            isWhisper: whisper, ownerId: sender.id,
            ...(polyglot?.replyLanguage ? { language: polyglot.replyLanguage, languageSalt } : {})
        };
        if (whisper) {
            await createPrivateDialogueMessage(tokenDoc, sender, npcData.name, reply.text, 'npc', game.user, polyglot?.replyLanguage);
            return { whisper: true };
        }

        await this.appendEntry(tokenDoc, reply, publicDialogue ? tokenDoc : null);
        return { publicReply: reply };
    }

    static async addItemToActor(actor, itemData) {
        // Проверяем, есть ли такой предмет (по имени и типу)
        const existingItem = actor.items.find(i => i.name === itemData.name && i.type === itemData.type);
        
        if (existingItem && existingItem.system && existingItem.system.quantity !== undefined) {
            const currentQty = existingItem.system.quantity || 1;
            const addQty = itemData.system?.quantity || 1;
            return await existingItem.update({ "system.quantity": currentQty + addQty });
        } else {
            const data = foundry.utils.duplicate(itemData);
            if (data._id) delete data._id;
            const [newItem] = await actor.createEmbeddedDocuments("Item", [data]);
            return newItem;
        }
    }
}
