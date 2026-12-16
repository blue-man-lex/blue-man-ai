import { finalizeQuest, transferManualReward } from './quest-rewards.js';
import { MOD_ID } from './settings.js';
import { BlueManFlagHandler, readWhisperText } from './flag-handler.js';
import { BlueManSystemManager } from '../systems/adapters/system-manager.js';
import { BlueManButtonHandler } from '../systems/ui/button-handler.js';
import { BlueManMagicHandler } from '../systems/ui/magic-handler.js';
import { QuestService } from '../systems/quest-system/quest-service.js';

const thefts = new Map();

function requireRule(condition) {
    if (!condition) throw new Error('Действие недоступно для этого персонажа или сцены.');
}

function sceneFor(sender, sceneId) {
    const scene = game.scenes.get(sceneId);
    requireRule(scene && (sender.isGM || sender.viewedScene === sceneId || (sender.viewedScene == null && scene.active)));
    return scene;
}

function npcFor(sender, scene, tokenId) {
    const token = scene.tokens.get(tokenId);
    requireRule(token?.actor && (sender.isGM || (!token.hidden && !token.actor.hasPlayerOwner)));
    return token;
}

function participants(sender, data) {
    const scene = sceneFor(sender, data.sceneId);
    const npc = npcFor(sender, scene, data.tokenId);
    const player = scene.tokens.get(data.playerTokenId);
    requireRule(sender.isGM && !data.playerTokenId || (
        player?.actor && player.actor.uuid !== npc.actor.uuid &&
        (sender.isGM || (!player.hidden && player.actor.testUserPermission(sender, 'OWNER')))
    ));
    return { npc, player: player?.actor, playerToken: player };
}

function requirePlayer(player) {
    requireRule(player);
    return player;
}

function asDialog(npc, player) {
    return { npcToken: { document: npc, actor: npc.actor }, playerToken: { actor: player } };
}

async function questSource(sender, source, questUuid) {
    const scene = sceneFor(sender, source?.sceneId);
    if (source.tileId) {
        const tile = scene.tiles.get(source.tileId);
        const folderUuid = tile?.getFlag(MOD_ID, 'board')?.boardFolderUuid;
        const folder = folderUuid && await fromUuid(folderUuid);
        requireRule(tile && (sender.isGM || !tile.hidden) && folder?.contents?.some(doc => doc.uuid === questUuid));
        return 'Доска Объявлений';
    }

    const npc = npcFor(sender, scene, source.tokenId);
    requireRule(BlueManFlagHandler.isQuestActive(npc) && BlueManFlagHandler.getQuestUuid(npc) === questUuid);
    return npc.name;
}

export const gmCommands = {
    async viewer(sender, data) {
        const npc = npcFor(sender, sceneFor(sender, data.sceneId), data.tokenId);
        const viewers = new Set(npc.getFlag(MOD_ID, 'viewers') ?? []);
        const previous = viewers.has(sender.id);
        if (previous === (data.open === true)) return true;
        if (data.open === true) viewers.add(sender.id);
        else viewers.delete(sender.id);
        await npc.setFlag(MOD_ID, 'viewers', [...viewers]);
        return true;
    },

    async dialogue(sender, data) {
        const { npc, player, playerToken } = participants(sender, data);
        const socialStatus = npc.getFlag(MOD_ID, 'socialStatus') ?? {};
        if (data.magicItemId) {
            requirePlayer(player);
            const item = BlueManMagicHandler.getSocialSpells(player).find(spell => spell.id === data.magicItemId);
            requireRule(item);
            return BlueManFlagHandler.replyToNPC(npc, player, sender,
                `[SYSTEM EVENT]: Player used magic or an ability (${item.name}). React to its effect in character.`,
                { recordPlayer: false, socialStatus }
            );
        }

        if (data.whisperMessageId) {
            const message = game.messages.get(data.whisperMessageId);
            const flags = message?.getFlag(MOD_ID, 'privateDialogue');
            requireRule(message?.author?.id === sender.id && flags?.role === 'player' && flags.tokenUuid === npc.uuid
                && flags.ownerId === sender.id && message.whisper.includes(game.user.id) && message.whisper.includes(sender.id));
            const text = readWhisperText(message).trim();
            requireRule(text && text.length <= 2000);
            return BlueManFlagHandler.replyToNPC(npc, player, sender, text, { whisper: true, recordPlayer: false, socialStatus });
        }
        const text = typeof data.text === 'string' && data.text.trim();
        requireRule(text && text.length <= 2000);
        const result = await BlueManFlagHandler.replyToNPC(npc, player, sender, text, { socialStatus, speakerToken: playerToken });
        return result?.replyUnavailable ? result : Boolean(result);
    },

    social(sender, data) {
        const allowed = ['roll-insight', 'roll-persuasion', 'roll-intimidation', 'roll-performance'];
        requireRule(allowed.includes(data.action));
        const { npc, player } = participants(sender, data);
        return BlueManButtonHandler.runSocialAction(data.action, asDialog(npc, requirePlayer(player)), sender);
    },

    analyze(sender, data) {
        const { npc, player } = participants(sender, data);
        return BlueManButtonHandler.runAnalysis(npc, requirePlayer(player), sender);
    },

    async transferItem(sender, data) {
        const { npc, player } = participants(sender, data);
        requirePlayer(player);
        requireRule(data.currency && typeof data.currency === 'object' && !Array.isArray(data.currency));
        const adapter = BlueManSystemManager.adapter;
        const config = adapter.getCurrencyConfig(player);
        const currencies = Object.entries(data.currency);
        requireRule(currencies.every(([key, amount]) =>
            Object.hasOwn(config, key) && Number.isSafeInteger(amount) && amount > 0 && amount <= config[key].max
        ));
        const item = data.itemId && adapter.getTransferableItems(player).find(entry => entry.id === data.itemId);
        requireRule((!data.itemId || item) && (item || currencies.length));
        return BlueManFlagHandler.transferGift(npc, player, item, Object.fromEntries(currencies));
    },

    async startSteal(sender, data) {
        const { npc, player } = participants(sender, data);
        const adapter = BlueManSystemManager.adapter;
        const roll = await new Roll(adapter.getSkillRollFormula(adapter.getSkillValue(requirePlayer(player), 'ste'))).evaluate();
        const dc = adapter.getPassiveSkill(npc.actor, 'prc');
        const success = roll.total >= dc;
        if (success) {
            const id = foundry.utils.randomID();
            thefts.set(id, { senderId: sender.id, npc: npc.uuid, player: player.uuid, count: 0, expires: Date.now() + 120000 });
            for (const [key, session] of thefts) {
                if (session.expires <= Date.now()) thefts.delete(key);
            }
            return { id, roll: roll.total, dc, success };
        }
        await BlueManFlagHandler.triggerAlarm(npc);
        return { roll: roll.total, dc, success };
    },

    async steal(sender, data) {
        const { npc, player } = participants(sender, data);
        requirePlayer(player);
        const session = thefts.get(data.sessionId);
        requireRule(session?.senderId === sender.id && session.npc === npc.uuid && session.player === player.uuid && session.expires > Date.now());
        const item = npc.actor.items.get(data.itemId);
        requireRule(item && ['weapon', 'equipment', 'consumable', 'tool', 'loot', 'backpack'].includes(item.type));
        const adapter = BlueManSystemManager.adapter;
        const roll = await new Roll(adapter.getSkillRollFormula(adapter.getSkillValue(player, 'slt'))).evaluate();
        const dc = Math.max(10 + session.count * 5, adapter.getPassiveSkill(npc.actor, 'prc'));
        if (roll.total < dc) {
            thefts.delete(data.sessionId);
            await BlueManFlagHandler.triggerAlarm(npc);
            return { roll: roll.total, dc, success: false };
        }
        await BlueManFlagHandler.moveInventoryItem(item, player);
        session.count++;
        try {
            await BlueManFlagHandler.appendEntry(npc, { speaker: 'Система', text: `Успешная кража: ${item.name}`, isSystem: true });
        } catch (error) {
            console.warn('Blue Man AI | Theft was completed without updating the log', error);
        }
        return { roll: roll.total, dc, success: true, count: session.count, name: item.name };
    },

    async acceptQuest(sender, { questUuid, source }) {
        const name = await questSource(sender, source, questUuid);
        if (QuestService.getQuests().some(quest => quest.id === questUuid)) return true;
        return QuestService.addQuest(questUuid, name, source);
    },

    async claimReward(sender, { containerUuid, actorUuid, index, version }) {
        requireRule(typeof containerUuid === 'string' && typeof actorUuid === 'string' && Number.isInteger(index) && index >= 0);
        const [container, actor] = await Promise.all([fromUuid(containerUuid), fromUuid(actorUuid)]);
        requireRule(actor?.documentName === 'Actor' && (sender.isGM || actor.testUserPermission(sender, 'OWNER')));
        if (container?.documentName === 'Token') {
            if (!sender.isGM) {
                sceneFor(sender, container.parent?.id);
                requireRule(!container.hidden && !container.actor?.hasPlayerOwner);
            }
        } else {
            requireRule(container?.documentName === 'Actor' && container.getFlag(MOD_ID, 'isBoardRewardActor'));
        }
        return BlueManFlagHandler.claimReward(container, index, version, actor);
    },

    async manualReward(sender, data) {
        requireRule(sender.isGM && Array.isArray(data.itemIds) && data.currency && typeof data.currency === 'object');
        const { npc, player } = participants(sender, data);
        requirePlayer(player);
        const available = BlueManSystemManager.adapter.getTransferableItems(npc.actor);
        const items = [...new Set(data.itemIds)].map(id => available.find(item => item.id === id));
        requireRule(items.every(Boolean));
        return transferManualReward(npc.actor, player, items, data.currency);
    },

    async resolveQuest(sender, { questUuid, result, sceneId, tokenId }) {
        requireRule(sender.isGM);
        const quest = QuestService.getQuests().find(entry => entry.id === questUuid);
        const source = tokenId ? { sceneId, tokenId } : quest?.sourceRef;
        const npc = source?.tokenId ? npcFor(sender, sceneFor(sender, source.sceneId), source.tokenId) : null;
        if (npc) {
            requireRule(BlueManFlagHandler.getQuestUuid(npc) === questUuid && BlueManFlagHandler.isQuestActive(npc));
            if (tokenId && quest?.sourceRef?.tileId) requireRule(false);
            if (tokenId && quest?.sourceRef?.tokenId) requireRule(quest.sourceRef.sceneId === sceneId && quest.sourceRef.tokenId === tokenId);
        }
        return finalizeQuest(questUuid, result, npc);
    }
};
