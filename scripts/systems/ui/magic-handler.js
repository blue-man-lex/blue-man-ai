import { isComprehendLanguages } from '../../core/dialogue-languages.js';
import { DialogV2 } from './applications.js';
import { BlueManFlagHandler } from '../../core/flag-handler.js';
import { BlueManSystemManager } from '../adapters/system-manager.js';

export class BlueManMagicHandler {
    
    // БЕЛЫЙ СПИСОК (Whitelist)
    static get SOCIAL_SPELLS_WHITELIST() {
        return [
            // --- EN ---
            "friends", "charm person", "command", "detect thoughts", 
            "zone of truth", "hold person", "suggestion", "calm emotions", 
            "enthrall", "fear", "hypnotic pattern", "dominate person", 
            "modify memory", "geas", "antipathy/sympathy", "power word stun", 
            "sleep", "cause fear", "charm monster", "dominate monster",
            "hold monster", "mass suggestion", "glibness", "paraly", 
            
            // --- RU ---
            "дружба", "очарование", "приказ", "обнаружение мыслей",
            "зона правды", "удержание", "внушение", "умиротворение",
            "оцепенение", "страх", "гипнотический узор", "подчинение",
            "изменение памяти", "гэас", "антипатия", "симпатия", "слово силы",
            "сон", "навести страх", "развязность", "паралич"
        ];
    }

    // Поиск подходящих заклинаний/фитов у актера
    static getSocialSpells(actor) {
        if (!actor) return [];
        const whitelist = this.SOCIAL_SPELLS_WHITELIST;

        return actor.items.filter(i => {
            // 1. Фильтр типов
            const allowedTypes = ["spell", "feat", "consumable", "weapon", "equipment"];
            if (!allowedTypes.includes(i.type)) return false;
            
            // 2. Проверка подготовки (ТОЛЬКО для заклинаний)
            if (i.type === "spell") {
                if (i.system.method === 'spell' && i.system.prepared === 0 && i.system.level > 0) return false;
                const prep = i.system.preparation;
                if (prep) {
                    const mode = prep.method || prep.mode; 
                    const isPrepared = prep.prepared;
                    if (mode === "prepared" && !isPrepared) return false;
                }
            }

            if (isComprehendLanguages(i)) return true;

            // --- 3. ТОЧЕЧНЫЙ ПОИСК ---
            
            // А. Проверяем Название Самого Предмета
            if (whitelist.some(w => i.name.toLowerCase().includes(w))) return true;

            // Б. Проверяем Активности (Activities/Functions) - ТОЛЬКО для предметов
            if ((i.type === "weapon" || i.type === "equipment") && i.system.activities) {
                // В dnd5e 4.0+ activities - это Map или объект с итератором
                const activities = i.system.activities.values?.() || Object.values(i.system.activities);
                for (const activity of activities) {
                    if (activity.name && whitelist.some(w => activity.name.toLowerCase().includes(w))) {
                        return true; 
                    }
                }
            }

            return false;
        });
    }

    static openMagicDialog(dialogInstance) {
        const actor = dialogInstance.playerToken.actor;
        const spells = this.getSocialSpells(actor);
        const adapter = BlueManSystemManager.adapter;
        
        if (spells.length === 0) {
            return ui.notifications.warn("У вас нет подходящих заклинаний или магических предметов.");
        }

        let content = `<div class="blue-man-item-list" style="max-height: 400px; overflow-y: auto;">`;
        spells.forEach(s => {
            let typeLabel = "Способность";
            if (isComprehendLanguages(s)) typeLabel = 'Понимание речи · на себя';
            else if (s.type === 'spell') typeLabel = adapter.getSpellSchoolLabel(s);
            else if (s.type === 'consumable') typeLabel = "Предмет";
            else if (s.type === 'weapon' || s.type === 'equipment') typeLabel = "Маг. Артефакт";

            content += `
            <button type="button" class="blue-man-item-row magic-spell-row" data-action="cast" data-id="${s.id}" style="cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 5px;">
                <img src="${s.img}" width="36" height="36" style="border: 1px solid #4a3b2a; background: #000; flex-shrink: 0;">
                <div style="flex: 1;">
                    <div style="color: #e0d0b8; font-weight: bold; font-size: 1.1em;">${s.name}</div>
                    <div style="color: #888; font-size: 0.8em;">${typeLabel}</div>
                </div>
                <i class="fas fa-magic" style="color: #6fbff9; margin-right: 5px;"></i>
            </button>`;
        });
        content += `</div>`;

        const dialog = new DialogV2({
            window: { title: '🔮 Социальная Магия' },
            classes: ['blue-man-ai-window'],
            position: { width: 400 },
            content,
            buttons: [{ action: 'dismiss', label: 'Закрыть' }],
            actions: {
                async cast(_event, target) {
                    const item = actor.items.get(target.dataset.id);
                    if (!item) return;
                    if (!isComprehendLanguages(item) && !game.users.activeGM) {
                        ui.notifications.warn('Подключите ведущего для социальной магии.');
                        return;
                    }
                    await dialog.close();
                    try {
                        const used = await item.use();
                        if (!used || isComprehendLanguages(item)) return;
                        await BlueManFlagHandler.requestAI(dialogInstance, '', { magicItemId: item.id });
                    } catch (error) {
                        console.warn('Blue Man AI | Social magic failed', error);
                        ui.notifications.warn('Не удалось применить предмет или получить реакцию NPC.');
                    }
                }
            }
        });
        return dialog.render({ force: true });
    }
}
