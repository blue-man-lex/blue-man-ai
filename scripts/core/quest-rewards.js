import { MOD_ID } from './settings.js';
import { BlueManFlagHandler, tokenReference } from './flag-handler.js';
import { sendEvent, queueDialogue } from './transport.js';
import { QuestService } from '../systems/quest-system/quest-service.js';
import { BlueManSystemManager } from '../systems/adapters/system-manager.js';

export function ruleError(code) {
    return Object.assign(new Error(code), { code });
}

export async function finalizeQuest(questUuid, status, tokenDoc = null) {
    const quest = QuestService.getQuests().find(entry => entry.id === questUuid);
    if (!quest || quest.status !== 'active' || !['completed', 'failed'].includes(status)) {
        throw ruleError('QUEST_INACTIVE');
    }
    if (quest.rewardState === 'pending' || quest.rewardState === 'review') throw ruleError('QUEST_REVIEW');

    const updateQuest = patch => QuestService.saveQuests(QuestService.getQuests().map(entry =>
        entry.id === questUuid ? { ...entry, ...patch } : entry
    ));
    const planned = status === 'completed' ? await planRewards(quest.rewards, tokenDoc) : null;
    const undo = [];
    if (planned) await updateQuest({ rewardState: 'pending' });

    try {
        if (planned) {
            for (const [actor, update] of planned.balances) {
                const before = Object.fromEntries(Object.keys(update).map(key => [key, foundry.utils.getProperty(actor, key)]));
                await actor.update(update);
                undo.push(() => actor.update(before));
            }
            if (planned.container) {
                const previous = planned.container.getFlag(MOD_ID, 'questLoot');
                await planned.container.setFlag(MOD_ID, 'questLoot', [...(previous ?? []), ...planned.loot]);
                undo.push(() => previous === undefined
                    ? planned.container.unsetFlag(MOD_ID, 'questLoot')
                    : planned.container.setFlag(MOD_ID, 'questLoot', previous));
            }
        }
        await updateQuest({ status, rewardState: planned ? 'complete' : 'none' });
    } catch (error) {
        const restored = await rollbackWrites(undo);
        if (planned) await updateQuest({ rewardState: restored ? 'none' : 'review' });
        if (!restored) throw ruleError('QUEST_REVIEW');
        throw error;
    }

    if (planned?.container) {
        const container = planned.container;
        const isNpc = Boolean(tokenDoc);
        try {
            await sendEvent(isNpc ? 'openRewardWindow' : 'openBoardRewardWindow',
                isNpc ? tokenReference(container) : { actorId: container.id }, planned.recipients);
            const attribute = isNpc ? 'data-token-id' : 'data-actor-id';
            await ChatMessage.create({
                content: `<button type="button" class="blue-man-open-reward-btn" ${attribute}="${container.id}">Открыть награду</button>`,
                speaker: { alias: 'Сундук наград' }
            });
        } catch (error) {
            console.warn('Blue Man AI | Reward awarded, window notification failed', error);
            ui.notifications.warn('Награда сохранена. Проверьте открытие сундука у игроков.');
        }
    }

    if (tokenDoc) {
        const outcome = status === 'completed';
        void queueDialogue(tokenReference(tokenDoc), async () => {
            await BlueManFlagHandler.changeReputation(tokenDoc, outcome ? 10 : -10);
            await BlueManFlagHandler.appendEntry(tokenDoc, {
                speaker: 'Система', text: outcome ? 'Задание выполнено' : 'Задание провалено', isSystem: true
            });
            await BlueManFlagHandler.replyToNPC(tokenDoc, null, game.user,
                outcome ? '[SYSTEM EVENT]: The party completed the quest.' : '[SYSTEM EVENT]: The party failed the quest.',
                { recordPlayer: false });
        }).catch(error => console.warn('Blue Man AI | Quest resolved, NPC feedback failed', error));
    }
    return true;
}

async function planRewards(rewards, tokenDoc) {
    const items = rewards?.items ?? [];
    const amounts = rewards?.currency ?? [];
    if (!items.length && !amounts.length) return null;
    const players = game.users.filter(user => user.active && !user.isGM && user.character);
    const actors = [...new Map(players.map(user => [user.character.id, user.character])).values()];
    if (!actors.length) throw ruleError('QUEST_NO_PLAYERS');

    const loot = [];
    for (const reward of items) {
        const item = await fromUuid(reward.uuid);
        if (item?.documentName !== 'Item') throw ruleError('QUEST_BAD_REWARD');
        loot.push({ name: item.name, img: item.img, uuid: reward.uuid, qty: 1, data: item.toObject() });
    }

    const aliases = { пм: 'pp', зм: 'gp', эм: 'ep', см: 'sp', мм: 'cp' };
    const adapter = BlueManSystemManager.adapter;
    const config = adapter.getCurrencyConfig(actors[0]);
    const totals = {};
    for (const currency of amounts) {
        const key = String(currency.type || 'gp').toLowerCase();
        const type = aliases[key] ?? key;
        const amount = Number(currency.amount);
        if (!Object.hasOwn(config, type) || !Number.isSafeInteger(amount) || amount <= 0 ||
            !Number.isSafeInteger((totals[type] ?? 0) + amount)) throw ruleError('QUEST_BAD_REWARD');
        totals[type] = (totals[type] ?? 0) + amount;
    }
    const balances = actors.map(actor => {
        const shares = Object.fromEntries(Object.entries(totals)
            .map(([type, amount]) => [type, Math.floor(amount / actors.length)]).filter(([, amount]) => amount > 0));
        return [actor, adapter.updateCurrency(actor, shares)];
    }).filter(([, update]) => Object.keys(update).length);
    const container = loot.length ? (tokenDoc ?? await BlueManFlagHandler._getOrCreateBoardRewardActor()) : null;
    return { loot, balances, container, recipients: players.map(user => user.id) };
}

export async function rollbackWrites(undo) {
    let restored = true;
    for (const restore of undo.reverse()) {
        try { await restore(); }
        catch (error) {
            restored = false;
            console.error('Blue Man AI | Compensation failed', error);
        }
    }
    return restored;
}

export async function transferManualReward(source, target, items, currency) {
    const adapter = BlueManSystemManager.adapter;
    const entries = Object.entries(currency);
    const config = adapter.getCurrencyConfig(source);
    if (!entries.every(([key, amount]) => Object.hasOwn(config, key) && Number.isSafeInteger(amount) &&
        amount > 0 && amount <= config[key].max)) throw ruleError('QUEST_BAD_REWARD');
    if (!items.length && !entries.length) return false;

    const undo = [];
    try {
        if (entries.length) {
            for (const [actor, delta] of [[source, Object.fromEntries(entries.map(([key, amount]) => [key, -amount]))], [target, currency]]) {
                const update = adapter.updateCurrency(actor, delta);
                const previous = Object.fromEntries(Object.keys(update).map(key => [key, foundry.utils.getProperty(actor, key)]));
                await actor.update(update);
                undo.push(() => actor.update(previous));
            }
        }
        for (const item of items) {
            const original = item.toObject();
            const data = { ...original };
            delete data._id;
            const [created] = await target.createEmbeddedDocuments('Item', [data]);
            if (!created) throw new Error('Предмет не создан.');
            undo.push(() => created.delete());
            await item.delete();
            undo.push(() => source.createEmbeddedDocuments('Item', [original], { keepId: true }));
        }
    } catch (error) {
        if (!await rollbackWrites(undo)) throw ruleError('QUEST_REVIEW');
        throw error;
    }
    return true;
}
