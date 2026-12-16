import { MOD_ID } from './settings.js';

const VAULT = 'encryptedProviderCredentials';
const RELOAD_KEY = 'blue-man-ai.vault-reload';
const RELOAD_WINDOW_MS = 120_000;
const credentialKeys = [
    'apiKey', 'geminiAmbientKey', 'deepseekApiKey', 'gptApiKey', 'yandexIamToken', 'customApiKey',
    'deepseekAmbientKey', 'gptAmbientKey', 'yandexAmbientIamToken', 'customAmbientApiKey'
];
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let unlocked;
let writes = Promise.resolve();

export const isCredential = key => credentialKeys.includes(key);
export const credentialsUnlocked = () => Boolean(game.user?.isGM && unlocked);

export function registerCredentials() {
    game.settings.register(MOD_ID, VAULT, { scope: 'world', config: false, type: Object, default: {} });
}

export function getCredential(key) {
    return credentialsUnlocked() && isCredential(key) ? unlocked.values[key] ?? '' : '';
}

const toBase64 = bytes => btoa(String.fromCharCode(...bytes));
const fromBase64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));

function importVaultKey(material) {
    return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function readVault(stored, key) {
    const decoded = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(stored.iv) }, key, fromBase64(stored.data)
    );
    return JSON.parse(decoder.decode(decoded));
}

export async function initializeCredentialSession() {
    window.addEventListener('pageswap', event => {
        const vault = unlocked;
        unlocked = undefined;
        // Only a committed reload of this page can carry the unlock forward.
        if (!game.user?.isGM || !vault || event.activation?.navigationType !== 'reload'
            || event.activation.entry?.url !== location.href) return;
        try {
            sessionStorage.setItem(RELOAD_KEY, JSON.stringify({
                world: game.world.id,
                user: game.user.id,
                salt: toBase64(vault.salt),
                material: toBase64(vault.material),
                expires: Date.now() + RELOAD_WINDOW_MS
            }));
        } catch {
            // Restricted browser storage leaves the next page locked.
        }
    });

    try {
        const pending = sessionStorage.getItem(RELOAD_KEY);
        sessionStorage.removeItem(RELOAD_KEY);
        if (!pending || !game.user?.isGM || !globalThis.crypto?.subtle
            || performance.getEntriesByType('navigation')[0]?.type !== 'reload') return;

        const saved = JSON.parse(pending);
        const stored = game.settings.get(MOD_ID, VAULT);
        if (stored.version !== 1 || saved.world !== game.world.id || saved.user !== game.user.id
            || saved.salt !== stored.salt || !(saved.expires > Date.now())) return;

        const material = fromBase64(saved.material);
        const key = await importVaultKey(material);
        const values = await readVault(stored, key);
        if (!unlocked && game.user?.isGM && game.user.id === saved.user
            && game.settings.get(MOD_ID, VAULT).iv === stored.iv) {
            unlocked = { key, material, salt: fromBase64(stored.salt), values, revision: stored.iv };
        }
    } catch {
        // Invalid or unavailable reload data can be replaced by unlocking manually.
    }
}

export async function unlockCredentials(password) {
    if (!game.user?.isGM) throw new Error('Настройка ключей доступна ведущему.');
    if (!globalThis.crypto?.subtle) throw new Error('Откройте Foundry через HTTPS или localhost.');
    if (typeof password !== 'string' || password.length < 12) throw new Error('Введите пароль длиной от 12 символов.');

    const stored = game.settings.get(MOD_ID, VAULT);
    const exists = Boolean(stored.version);
    if (exists && stored.version !== 1) throw new Error('Версия хранилища не поддерживается.');
    const salt = exists ? fromBase64(stored.salt) : crypto.getRandomValues(new Uint8Array(16));
    const passwordKey = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const material = new Uint8Array(await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, passwordKey, 256
    ));
    const key = await importVaultKey(material);
    let values = {};
    if (exists) {
        try {
            values = await readVault(stored, key);
        } catch {
            throw new Error('Пароль не подошёл или хранилище повреждено.');
        }
    }

    const world = game.settings.storage.get('world');
    const old = [];
    for (const name of credentialKeys) {
        const id = `${MOD_ID}.${name}`;
        const docs = [world.getSetting?.(id), world.getSetting?.(id, game.user.id)].filter(Boolean);
        for (const doc of docs) {
            if (old.some(entry => entry.id === doc.id)) continue;
            const value = typeof doc.value === 'string' ? doc.value.trim() : '';
            if (value && !values[name]) values[name] = value;
            old.push(doc);
        }
    }
    const candidate = { key, material, salt, values, revision: stored.iv };
    if ((!exists || old.length) && game.users.activeGM?.id !== game.user.id) {
        throw new Error("Создание и перенос хранилища выполняет активный ведущий.");
    }
    if (!exists || old.length) await writeVault(candidate, values);
    unlocked = candidate;
    for (const doc of old) await doc.delete();
}

export async function saveCredential(name, value) {
    if (!credentialsUnlocked() || !isCredential(name)) {
        throw new Error('Сначала разблокируйте хранилище ключей.');
    }
    const save = writes.then(async () => {
        const vault = unlocked;
        if (!vault) throw new Error('Сначала разблокируйте хранилище ключей.');
        const values = { ...vault.values, [name]: String(value ?? '').trim() };
        await writeVault(vault, values);
        vault.values = values;
    });
    writes = save.catch(() => {});
    return save;
}

async function writeVault(vault, values) {
    if (game.users.activeGM?.id !== game.user.id) throw new Error('Сохранение доступно активному ведущему.');
    if (game.settings.get(MOD_ID, VAULT).iv !== vault.revision) {
        throw new Error("Хранилище изменилось. Перезагрузите страницу и разблокируйте его снова.");
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, vault.key, encoder.encode(JSON.stringify(values)));
    const revision = toBase64(iv);
    await game.settings.set(MOD_ID, VAULT, { version: 1, salt: toBase64(vault.salt), iv: revision, data: toBase64(new Uint8Array(data)) });
    vault.revision = revision;
}
