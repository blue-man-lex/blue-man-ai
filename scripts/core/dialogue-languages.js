const MODULE_ID = 'blue-man-ai';
const COMPREHEND = 'comprehendLanguages';
const HOUR = 3600;

function languageKey(value) {
    return String(value ?? '').trim().toLowerCase().replace(/[\s'’]+/g, '_');
}

export function polyglotIntegration() {
    if (!game.settings.get(MODULE_ID, 'enablePolyglotIntegration')) return null;
    const polyglot = game.modules.get('polyglot')?.active && game.polyglot;
    if (polyglot?.provider?.languages && typeof polyglot.getUserLanguages === 'function'
        && typeof polyglot.scrambleString === 'function') return polyglot;
    return null;
}

function spokenLanguages(actor, polyglot) {
    if (!actor) return new Set();
    return new Set(Array.from(polyglot.getUserLanguages([actor])[0], languageKey));
}

function activeComprehension(actor) {
    return actor?.effects?.find(effect => effect.active && effect.getFlag(MODULE_ID, COMPREHEND)
        && (effect.getFlag(MODULE_ID, 'comprehendUntil') ?? 0) > game.time.worldTime);
}

function understands(actor, language, polyglot, spoken = spokenLanguages(actor, polyglot)) {
    if (!language) return true;
    if (activeComprehension(actor)) return true;
    return spoken.has(language) || [polyglot.omniglot, polyglot.comprehendLanguages, polyglot.truespeech]
        .map(languageKey).some(special => special && spoken.has(special));
}

function actualLanguages(known, polyglot) {
    const special = [polyglot.omniglot, polyglot.comprehendLanguages, polyglot.truespeech].map(languageKey);
    return [...known].filter(lang => !special.includes(lang) && Object.hasOwn(polyglot.provider.languages, lang));
}

export function dialogueLanguages(npc, player) {
    const polyglot = polyglotIntegration();
    if (!polyglot || !npc) return null;
    const npcKnown = spokenLanguages(npc, polyglot);
    const playerKnown = spokenLanguages(player, polyglot);
    const npcSpoken = actualLanguages(npcKnown, polyglot);
    const playerSpoken = actualLanguages(playerKnown, polyglot);
    const shared = npcSpoken.find(language => playerSpoken.includes(language));
    const replyLanguage = shared ?? npcSpoken[0];
    const playerLanguage = shared ?? playerSpoken[0];
    if (!replyLanguage) return null;
    return {
        polyglot: true,
        replyLanguage,
        playerLanguage,
        npcUnderstands: understands(npc, playerLanguage, polyglot, npcKnown),
        hasShared: Boolean(shared),
        npcLangs: npcSpoken.map(key => polyglot.provider.languages[key]?.label ?? key).join(', ')
    };
}

export function languagePresentation(message, actor) {
    const polyglot = polyglotIntegration();
    const language = message.language;
    if (!polyglot || !language || message.isSystem || (game.user.isGM && !polyglot.settings?.runifyGM)
        || understands(actor, language, polyglot)) return message;
    if (!Object.hasOwn(polyglot.provider.languages, language)) {
        return { ...message, text: 'Неразборчивая речь', isRunic: true };
    }

    // The ASCII input also works with Polyglot's ASCII-only rune regex on Cyrillic dialogue.
    const normalized = String(message.text).replace(/[^\x00-\x7f]/gu, 'x');
    const text = polyglot.scrambleString(normalized, message.languageSalt ?? language, language);
    const alphabet = polyglot.provider.getLanguageFont(language);
    const font = polyglot.provider.fonts[alphabet]?.fontFamily;
    return {
        ...message,
        text: text !== normalized && font ? text : normalized.replace(/\S/g, 'ᚱ'),
        runeFont: text !== normalized ? font : undefined,
        isRunic: true
    };
}

export function isComprehendLanguages(item) {
    return item?.type === 'spell' && [item.system?.identifier, item.name].some(value =>
        /^(comprehend[\s_-]+languages|понимание языков)$/.test(String(value ?? '').trim().toLowerCase())
    );
}

export async function activateComprehension(item) {
    const polyglot = polyglotIntegration();
    const actor = item.actor;
    if (!polyglot || !isComprehendLanguages(item) || !actor?.isOwner) return;
    const marker = languageKey(polyglot.comprehendLanguages);
    const previous = activeComprehension(actor);
    if (!previous && marker && spokenLanguages(actor, polyglot).has(marker)) return;

    const time = Math.floor(game.time.worldTime);
    const effect = {
        name: item.name, img: item.img, origin: item.uuid, transfer: false,
        duration: { value: HOUR, units: 'seconds', expiry: 'turnStart' },
        start: { time }, disabled: false,
        flags: { [MODULE_ID]: { [COMPREHEND]: true, comprehendUntil: time + HOUR } }
    };
    if (marker) {
        effect.changes = [{ key: 'system.traits.languages.value', mode: CONST.ACTIVE_EFFECT_MODES.ADD, value: marker }];
    }
    if (previous) await previous.update(effect);
    else await actor.createEmbeddedDocuments('ActiveEffect', [effect]);
}
