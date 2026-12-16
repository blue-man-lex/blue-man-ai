import { MOD_ID } from './settings.js';

const completed = new Map();
let socket;
const queues = new Map();
const REQUEST_TIMEOUT = 45000;
const CACHE_TIME = 5 * 60 * 1000;

function enqueue(scope, operation) {
    const result = (queues.get(scope) ?? Promise.resolve()).then(operation);
    const settled = result.catch(() => {});
    queues.set(scope, settled);
    void settled.then(() => {
        if (queues.get(scope) === settled) queues.delete(scope);
    });
    return result;
}

export function queueDialogue({ sceneId, tokenId }, operation) {
    return enqueue(`dialogue:${sceneId}:${tokenId}`, operation);
}

export function registerTransport(commands, events) {
    Hooks.once('socketlib.ready', () => {
        socket = globalThis.socketlib.registerModule(MOD_ID);
        socket.register('command', async function (request) {
            if (game.users.activeGM?.id !== game.user.id) throw new Error('Ведущий сменился.');
            const sender = game.users.get(this.socketdata.userId);
            const { id, action, data, expiresAt } = request ?? {};
            if (!sender || typeof id !== 'string' || id.length > 64 || !Object.hasOwn(commands, action)) {
                throw new Error('Недопустимый запрос Blue Man AI.');
            }

            const now = Date.now();
            for (const [key, entry] of completed) {
                if (entry.expires <= now) completed.delete(key);
            }
            const key = `${sender.id}:${id}`;
            const previous = completed.get(key);
            if (previous) return previous.result;

            const dialogue = action === 'dialogue' || action === 'social' || action === 'analyze';
            const operation = async () => {
                if (game.users.activeGM?.id !== game.user.id || (expiresAt && Date.now() >= expiresAt)) {
                    return { accepted: false, reason: 'expired' };
                }
                try {
                    return { accepted: true, value: await commands[action](sender, data ?? {}) };
                } catch (error) {
                    console.warn('Blue Man AI | GM command failed:', action, error);
                    return { accepted: false, reason: error?.code ?? 'refused' };
                }
            };
            const result = dialogue ? queueDialogue(data ?? {}, operation) : enqueue('world', operation);
            const entry = { result, expires: Infinity };
            completed.set(key, entry);
            const finish = () => { entry.expires = Date.now() + CACHE_TIME; };
            result.then(finish, finish);
            return result;
        });
        socket.register('event', function (action, data) {
            if (!game.users.get(this.socketdata.userId)?.isGM || !Object.hasOwn(events, action)) return false;
            return events[action](data);
        });
    });
}

export async function requestGM(action, data, { id = foundry.utils.randomID() } = {}) {
    if (!socket || !game.users.activeGM) {
        ui.notifications.warn('Blue Man AI: подключите ведущего и включите SocketLib.');
        return false;
    }

    const timeout = action === 'dialogue' ? 120000 : REQUEST_TIMEOUT;
    let timer;
    try {
        const deadline = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Ведущий ещё не подтвердил действие. Проверьте состояние перед повтором.')), timeout);
        });
        const request = { id, action, data, expiresAt: Date.now() + timeout };
        const target = game.users.activeGM.id;
        const response = await Promise.race([socket.executeAsUser('command', target, request), deadline]);
        if (response?.accepted) return response.value;
        const messages = {
            STALE_LOOT: 'Список наград изменился. Окно обновлено.',
            QUEST_INACTIVE: 'Квест уже закрыт или ещё не принят группой.',
            QUEST_NO_PLAYERS: 'Для выдачи награды нужен подключённый игрок с персонажем.',
            QUEST_BAD_REWARD: 'Проверьте ссылки на предметы и валюту в награде квеста.',
            QUEST_REVIEW: 'Выдачу нужно сверить вручную перед повтором.',
            AI_UNAVAILABLE: 'Провайдер AI не вернул ответ. Проверьте подключение и модель.',
            expired: 'Ведущий не успел обработать действие.',
            refused: 'Blue Man AI: ведущий отклонил действие. Проверьте состояние и права доступа.'
        };
        ui.notifications.warn(messages[response?.reason] ?? messages.refused);
        return false;
    } catch (error) {
        console.warn('Blue Man AI | GM request failed:', action, error);
        ui.notifications.warn(error instanceof Error && error.message.startsWith('Ведущий')
            ? error.message
            : 'Blue Man AI: ведущий не подтвердил действие. Проверьте состояние и права доступа.');
        return false;
    } finally {
        clearTimeout(timer);
    }
}

export function sendEvent(action, data, recipients = game.users.filter(user => user.active).map(user => user.id)) {
    if (!game.user.isGM || !socket || !recipients.length) return;
    return socket.executeForUsers('event', [...new Set(recipients)], action, data);
}
